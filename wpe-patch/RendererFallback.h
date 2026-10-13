/**
 * Askly: plain OpenGL ES renderer for WPE Android.
 *
 * Igalia's own renderer needs ASurfaceControl (Android 10+). This one only needs
 * AHardwareBuffer (Android 8+) + EGL/GLES2: every frame WebKit produces is
 * imported as an EGLImage and drawn as a full-screen textured quad into the
 * SurfaceView's window. Everything runs on the Android main thread, which is
 * the same thread WPE's GLib main loop and the JNI surface callbacks use.
 */

#pragma once

#include "Renderer.h"

#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES2/gl2.h>
#include <GLES2/gl2ext.h>
#include <memory>
#include <wpe-android/view-backend.h>

class RendererFallback final : public Renderer {
public:
    RendererFallback(WPEAndroidViewBackend* viewBackend, uint32_t width, uint32_t height);
    ~RendererFallback() override;

    RendererFallback(RendererFallback&&) = delete;
    RendererFallback& operator=(RendererFallback&&) = delete;
    RendererFallback(const RendererFallback&) = delete;
    RendererFallback& operator=(const RendererFallback&) = delete;

    uint32_t width() const noexcept override { return m_width; }
    uint32_t height() const noexcept override { return m_height; }

    void onSurfaceCreated(ANativeWindow* window) noexcept override;
    void onSurfaceChanged(int format, uint32_t width, uint32_t height) noexcept override;
    void onSurfaceRedrawNeeded() noexcept override;
    void onSurfaceDestroyed() noexcept override;

    void commitBuffer(std::shared_ptr<ScopedWPEAndroidBuffer> buffer, std::shared_ptr<ScopedFD> fenceFD) override;

private:
    bool createSurfaceResources();
    void destroySurfaceResources() noexcept;
    bool draw(AHardwareBuffer* hardwareBuffer);
    static void waitForFence(int fenceFD);

    WPEAndroidViewBackend* m_viewBackend = nullptr;
    uint32_t m_width = 0;
    uint32_t m_height = 0;

    ANativeWindow* m_window = nullptr;

    EGLDisplay m_display = EGL_NO_DISPLAY;
    EGLConfig m_config = nullptr;
    EGLContext m_context = EGL_NO_CONTEXT;
    EGLSurface m_surface = EGL_NO_SURFACE;

    PFNEGLGETNATIVECLIENTBUFFERANDROIDPROC m_getNativeClientBuffer = nullptr;
    PFNEGLCREATEIMAGEKHRPROC m_createImage = nullptr;
    PFNEGLDESTROYIMAGEKHRPROC m_destroyImage = nullptr;
    PFNGLEGLIMAGETARGETTEXTURE2DOESPROC m_imageTargetTexture2D = nullptr;

    GLuint m_program = 0;
    GLuint m_texture = 0;
    GLint m_attrPos = -1;
    GLint m_attrTexCoord = -1;
    GLint m_uniformTexture = -1;

    // The frame currently on screen. It is kept (not released to WebKit) so the
    // surface can be redrawn, and handed back when the next frame arrives.
    std::shared_ptr<ScopedWPEAndroidBuffer> m_lastBuffer;
};
