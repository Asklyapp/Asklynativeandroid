// Native iOS Bridge Wrapper
function triggerNativeHapticPattern(pattern) {
    if (window.triggerHapticPattern) {
        // Talks directly to the WKScriptMessageHandler defined in WebView.swift
        window.triggerHapticPattern(pattern);
    } else if (navigator.vibrate) {
        // Fallback for standard browsers / non-native viewports
        const totalDuration = pattern.reduce((acc, step) => acc + (step.delay || 0), 0);
        navigator.vibrate(totalDuration || 10);
    }
}

// Single light impact / selection
function triggerNativeHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "light", intensity: 0.7 }
    ]);
}

function triggerDoubleHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "medium", intensity: 0.8, delay: 0 },
        { type: "impact", style: "medium", intensity: 0.8, delay: 110 }
    ]);
}

function triggerTripleHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "light", intensity: 0.6, delay: 0 },
        { type: "impact", style: "medium", intensity: 0.8, delay: 100 },
        { type: "impact", style: "heavy", intensity: 1.0, delay: 100 }
    ]);
}

function triggerZipperHaptic() {
    const pattern = [];
    for (let i = 0; i < 6; i++) {
        pattern.push({
            type: "selection",
            style: "light",
            intensity: 0.5 + (i * 0.08),
            delay: i === 0 ? 0 : 40
        });
    }
    triggerNativeHapticPattern(pattern);
}

function triggerHeartbeatHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "heavy", intensity: 1.0, delay: 0 },
        { type: "impact", style: "soft", intensity: 0.6, delay: 150 }
    ]);
}

function triggerBounceHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "heavy", intensity: 0.9, delay: 0 },
        { type: "impact", style: "medium", intensity: 0.6, delay: 200 },
        { type: "impact", style: "light", intensity: 0.3, delay: 150 }
    ]);
}

function triggerRapidHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "rigid", intensity: 0.5, delay: 0 },
        { type: "impact", style: "rigid", intensity: 0.6, delay: 50 },
        { type: "impact", style: "rigid", intensity: 0.7, delay: 50 },
        { type: "impact", style: "rigid", intensity: 0.8, delay: 50 },
        { type: "impact", style: "rigid", intensity: 0.9, delay: 50 }
    ]);
}

function triggerLongGapHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "medium", intensity: 0.8, delay: 0 },
        { type: "impact", style: "medium", intensity: 0.8, delay: 450 },
        { type: "impact", style: "medium", intensity: 0.8, delay: 450 }
    ]);
}

function triggerSlowFadeHaptic() {
    triggerNativeHapticPattern([
        { type: "impact", style: "heavy", intensity: 1.0, delay: 0 },
        { type: "impact", style: "medium", intensity: 0.7, delay: 300 },
        { type: "impact", style: "light", intensity: 0.4, delay: 400 },
        { type: "impact", style: "soft", intensity: 0.2, delay: 500 }
    ]);
}
