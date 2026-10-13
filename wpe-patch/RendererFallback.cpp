#include "RendererFallback.h"

#include <android/hardware_buffer.h>
#include <android/native_window.h>
#include <poll.h>
#include <vector>

#include "Logging.h"

namespace {

const char* const kVertexShader = "attribute vec2 aPos;\n"
                                  "attribute vec2 aTexCoord;\n"
                                  "varying vec2 vTexCoord;\n"
                                  "void main() {\n"
                                  "  vTexCoord = aTexCoord;\n"
                                  "  gl_Position = vec4(aPos, 0.0, 1.0);\n"
                                  "}\n";

const char* const kFragmentShader = "precision mediump float;\n"
                                    "uniform sampler2D uTexture;\n"
                                    "varying vec2 vTexCoord;\n"
                                    "void main() {\n"
                                    "  gl_FragColor = texture2D(uTexture, vTexCoord);\n"
                                    "}\n";

GLuint compileShader(GLenum type, const char* source)
{
    GLuint shader = glCreateShader(type);
    glShaderSource(shader, 1, &source, nullptr);
    glCompileShader(shader);
    GLint ok = 0;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    if (ok == 0) {
        char log[512] = {};
        glGetShaderInfoLog(shader, sizeof(log) - 1, nullptr, log);
        Logging::logError("RendererFallback: shader compile failed: %s", log);
        glDeleteShader(shader);
        return 0;
    }
    return shader;
}

} // namespace

RendererFallback::RendererFallback(WPEAndroidViewBackend* viewBackend, uint32_t width, uint32_t height)
    : m_viewBackend(viewBackend)
    , m_width(width)
    , m_height(height)
{
    Logging::logDebug("RendererFallback(%p, %u, %u)", m_viewBackend, m_width, m_height);

    m_display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    eglInitialize(m_display, nullptr, nullptr);

    m_getNativeClientBuffer = reinterpret_cast<PFNEGLGETNATIVECLIENTBUFFERANDROIDPROC>(
        eglGetProcAddress("eglGetNativeClientBufferANDROID"));
    m_createImage = reinterpret_cast<PFNEGLCREATEIMAGEKHRPROC>(eglGetProcAddress("eglCreateImageKHR"));
    m_destroyImage = reinterpret_cast<PFNEGLDESTROYIMAGEKHRPROC>(eglGetProcAddress("eglDestroyImageKHR"));
    m_imageTargetTexture2D = reinterpret_cast<PFNGLEGLIMAGETARGETTEXTURE2DOESPROC>(
        eglGetProcAddress("glEGLImageTargetTexture2DOES"));

    if (m_getNativeClientBuffer == nullptr || m_createImage == nullptr || m_destroyImage == nullptr
        || m_imageTargetTexture2D == nullptr)
        Logging::logError("RendererFallback: EGL/GLES extensions for AHardwareBuffer import are missing");
}

RendererFallback::~RendererFallback()
{
    Logging::logDebug("~RendererFallback()");
    destroySurfaceResources();
    m_lastBuffer.reset();
}

bool RendererFallback::createSurfaceResources()
{
    static const EGLint strictConfig[] = {EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT, EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
        EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8, EGL_NONE};
    static const EGLint looseConfig[] = {EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT, EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
        EGL_RED_SIZE, 1, EGL_GREEN_SIZE, 1, EGL_BLUE_SIZE, 1, EGL_NONE};

    EGLint numConfigs = 0;
    if (!eglChooseConfig(m_display, strictConfig, &m_config, 1, &numConfigs) || numConfigs < 1) {
        if (!eglChooseConfig(m_display, looseConfig, &m_config, 1, &numConfigs) || numConfigs < 1) {
            Logging::logError("RendererFallback: no usable EGLConfig (0x%x)", eglGetError());
            return false;
        }
    }

    static const EGLint contextAttributes[] = {EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE};
    m_context = eglCreateContext(m_display, m_config, EGL_NO_CONTEXT, contextAttributes);
    if (m_context == EGL_NO_CONTEXT) {
        Logging::logError("RendererFallback: eglCreateContext failed (0x%x)", eglGetError());
        return false;
    }

    m_surface = eglCreateWindowSurface(m_display, m_config, m_window, nullptr);
    if (m_surface == EGL_NO_SURFACE) {
        Logging::logError("RendererFallback: eglCreateWindowSurface failed (0x%x)", eglGetError());
        return false;
    }

    eglBindAPI(EGL_OPENGL_ES_API);
    if (!eglMakeCurrent(m_display, m_surface, m_surface, m_context)) {
        Logging::logError("RendererFallback: eglMakeCurrent failed (0x%x)", eglGetError());
        return false;
    }
    // Present every frame as soon as WebKit hands it over; the display pacing is done by swap.
    eglSwapInterval(m_display, 1);

    GLuint vs = compileShader(GL_VERTEX_SHADER, kVertexShader);
    GLuint fs = compileShader(GL_FRAGMENT_SHADER, kFragmentShader);
    if (vs == 0 || fs == 0)
        return false;

    m_program = glCreateProgram();
    glAttachShader(m_program, vs);
    glAttachShader(m_program, fs);
    glLinkProgram(m_program);
    glDeleteShader(vs);
    glDeleteShader(fs);

    GLint linked = 0;
    glGetProgramiv(m_program, GL_LINK_STATUS, &linked);
    if (linked == 0) {
        Logging::logError("RendererFallback: program link failed");
        return false;
    }

    m_attrPos = glGetAttribLocation(m_program, "aPos");
    m_attrTexCoord = glGetAttribLocation(m_program, "aTexCoord");
    m_uniformTexture = glGetUniformLocation(m_program, "uTexture");

    glGenTextures(1, &m_texture);
    glBindTexture(GL_TEXTURE_2D, m_texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glBindTexture(GL_TEXTURE_2D, 0);
    return true;
}

void RendererFallback::destroySurfaceResources() noexcept
{
    if (m_display != EGL_NO_DISPLAY && m_context != EGL_NO_CONTEXT && m_surface != EGL_NO_SURFACE) {
        if (eglMakeCurrent(m_display, m_surface, m_surface, m_context)) {
            if (m_texture != 0)
                glDeleteTextures(1, &m_texture);
            if (m_program != 0)
                glDeleteProgram(m_program);
        }
    }
    m_texture = 0;
    m_program = 0;

    if (m_display != EGL_NO_DISPLAY) {
        eglMakeCurrent(m_display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (m_surface != EGL_NO_SURFACE)
            eglDestroySurface(m_display, m_surface);
        if (m_context != EGL_NO_CONTEXT)
            eglDestroyContext(m_display, m_context);
    }
    m_surface = EGL_NO_SURFACE;
    m_context = EGL_NO_CONTEXT;

    if (m_window != nullptr) {
        ANativeWindow_release(m_window);
        m_window = nullptr;
    }
}

void RendererFallback::onSurfaceCreated(ANativeWindow* window) noexcept
{
    Logging::logDebug("RendererFallback::onSurfaceCreated(%p)", window);
    destroySurfaceResources();
    m_window = window; // we now own the reference taken by the caller
    if (m_window == nullptr)
        return;

    if (!createSurfaceResources()) {
        destroySurfaceResources();
        return;
    }
    // A frame may have arrived before the surface existed.
    if (m_lastBuffer)
        draw(m_lastBuffer->buffer());
}

void RendererFallback::onSurfaceChanged(int /*format*/, uint32_t width, uint32_t height) noexcept
{
    m_width = width;
    m_height = height;
}

void RendererFallback::onSurfaceRedrawNeeded() noexcept
{
    if (m_lastBuffer)
        draw(m_lastBuffer->buffer());
}

void RendererFallback::onSurfaceDestroyed() noexcept
{
    Logging::logDebug("RendererFallback::onSurfaceDestroyed()");
    destroySurfaceResources();
}

void RendererFallback::waitForFence(int fenceFD)
{
    // A sync_file fd becomes readable once the fence signals.
    struct pollfd pfd = {fenceFD, POLLIN, 0};
    for (int attempt = 0; attempt < 10; ++attempt) {
        int rc = poll(&pfd, 1, 100);
        if (rc != 0)
            return; // signalled, or error: nothing more to wait for
    }
    Logging::logError("RendererFallback: gave up waiting for acquire fence");
}

bool RendererFallback::draw(AHardwareBuffer* hardwareBuffer)
{
    if (m_surface == EGL_NO_SURFACE || m_context == EGL_NO_CONTEXT || hardwareBuffer == nullptr
        || m_getNativeClientBuffer == nullptr)
        return false;
    if (!eglMakeCurrent(m_display, m_surface, m_surface, m_context))
        return false;

    EGLClientBuffer clientBuffer = m_getNativeClientBuffer(hardwareBuffer);
    static const EGLint imageAttributes[] = {EGL_IMAGE_PRESERVED_KHR, EGL_TRUE, EGL_NONE};
    EGLImageKHR image = m_createImage(m_display, EGL_NO_CONTEXT, EGL_NATIVE_BUFFER_ANDROID, clientBuffer, imageAttributes);
    if (image == EGL_NO_IMAGE_KHR) {
        Logging::logError("RendererFallback: eglCreateImageKHR failed (0x%x)", eglGetError());
        return false;
    }

    EGLint surfaceWidth = 0;
    EGLint surfaceHeight = 0;
    eglQuerySurface(m_display, m_surface, EGL_WIDTH, &surfaceWidth);
    eglQuerySurface(m_display, m_surface, EGL_HEIGHT, &surfaceHeight);
    glViewport(0, 0, surfaceWidth, surfaceHeight);

    glUseProgram(m_program);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, m_texture);
    m_imageTargetTexture2D(GL_TEXTURE_2D, image);
    glUniform1i(m_uniformTexture, 0);

    static const GLfloat positions[] = {-1.f, 1.f, 1.f, 1.f, -1.f, -1.f, 1.f, -1.f};
    static const GLfloat texCoords[] = {0.f, 0.f, 1.f, 0.f, 0.f, 1.f, 1.f, 1.f};
    glVertexAttribPointer(m_attrPos, 2, GL_FLOAT, GL_FALSE, 0, positions);
    glVertexAttribPointer(m_attrTexCoord, 2, GL_FLOAT, GL_FALSE, 0, texCoords);
    glEnableVertexAttribArray(m_attrPos);
    glEnableVertexAttribArray(m_attrTexCoord);
    glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    glDisableVertexAttribArray(m_attrPos);
    glDisableVertexAttribArray(m_attrTexCoord);

    eglSwapBuffers(m_display, m_surface);
    // The GPU must be done reading the buffer before it is handed back to WebKit.
    glFinish();

    glBindTexture(GL_TEXTURE_2D, 0);
    m_destroyImage(m_display, image);
    return true;
}

void RendererFallback::commitBuffer(std::shared_ptr<ScopedWPEAndroidBuffer> buffer, std::shared_ptr<ScopedFD> fenceFD)
{
    if (fenceFD && fenceFD->get() >= 0)
        waitForFence(fenceFD->get());

    draw(buffer->buffer());

    // The previous frame is no longer on screen: give it back to WebKit.
    if (m_lastBuffer)
        WPEAndroidViewBackend_dispatchReleaseBuffer(m_viewBackend, m_lastBuffer->wpeBuffer());
    m_lastBuffer = std::move(buffer);

    WPEAndroidViewBackend_dispatchFrameComplete(m_viewBackend);
}
