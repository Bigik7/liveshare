# Debug builds are not minified. Keep WebRTC JNI classes if release minify is turned on later.
-keep class org.webrtc.** { *; }
