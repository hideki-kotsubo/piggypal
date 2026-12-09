import Foundation
import AVFoundation
import Speech
import Capacitor

// docs/16 D339 — voice entry on the iOS app through Apple's own speech
// recognizer instead of WebKit's. WebKit's Web Speech stopped hearing
// audio after its first session until the app restarted (voice log,
// 2026-12-09: the mic opened, nothing was ever detected). The community
// plugin Android uses can't join this Swift Package Manager project
// (docs/73 D269), so this small one lives in the app itself, registered
// by FlowtabBridgeViewController below.
//
// Same shape as the Android plugin, so speechInput.ts drives both alike:
// start({ language }) resolves { matches: [text] } once the session ends,
// "partialResults" events carry what's been heard so far, stop() ends
// listening and keeps the words, abort() discards them. When to stop
// (silence, Done, the time limit) is decided in JS, as on the web path.
@objc(FlowtabSpeechPlugin)
public class FlowtabSpeechPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FlowtabSpeechPlugin"
    public let jsName = "FlowtabSpeech"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "abort", returnType: CAPPluginReturnPromise),
    ]

    private let audioEngine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var startCall: CAPPluginCall?
    private var heard = ""
    // Each start gets a new id; callbacks from an older task are ignored.
    private var sessionId = UUID()

    // "granted" only when both the mic and speech recognition are allowed;
    // "prompt" while either hasn't been asked yet.
    private func permissionState() -> String {
        let speech = SFSpeechRecognizer.authorizationStatus()
        let mic = AVAudioSession.sharedInstance().recordPermission
        if speech == .denied || speech == .restricted || mic == .denied { return "denied" }
        if speech == .authorized && mic == .granted { return "granted" }
        return "prompt"
    }

    @objc override public func checkPermissions(_ call: CAPPluginCall) {
        call.resolve(["speechRecognition": permissionState()])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        SFSpeechRecognizer.requestAuthorization { _ in
            AVAudioSession.sharedInstance().requestRecordPermission { _ in
                DispatchQueue.main.async {
                    call.resolve(["speechRecognition": self.permissionState()])
                }
            }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let language = call.getString("language") ?? Locale.current.identifier
        DispatchQueue.main.async {
            // A session still running is dropped, never left holding the mic.
            self.finish(rejecting: ("Replaced by a new session", "aborted"))

            guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)) else {
                call.reject("Speech recognition doesn't support \(language)", "language-not-supported")
                return
            }
            guard recognizer.isAvailable else {
                call.reject("Speech recognition not available right now", "network")
                return
            }

            let id = UUID()
            self.sessionId = id
            self.heard = ""
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
                try session.setActive(true, options: .notifyOthersOnDeactivation)

                let request = SFSpeechAudioBufferRecognitionRequest()
                request.shouldReportPartialResults = true
                let input = self.audioEngine.inputNode
                let format = input.outputFormat(forBus: 0)
                guard format.sampleRate > 0 else {
                    throw NSError(domain: "FlowtabSpeech", code: 1, userInfo: [NSLocalizedDescriptionKey: "No microphone input"])
                }
                input.removeTap(onBus: 0)
                input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                    request.append(buffer)
                }
                self.audioEngine.prepare()
                try self.audioEngine.start()

                self.request = request
                self.startCall = call
                self.task = recognizer.recognitionTask(with: request) { result, error in
                    DispatchQueue.main.async {
                        guard self.sessionId == id else { return }
                        if let result = result {
                            self.heard = result.bestTranscription.formattedString
                            self.notifyListeners("partialResults", data: ["text": self.heard])
                            if result.isFinal {
                                self.finish(resolving: self.heard)
                                return
                            }
                        }
                        if let error = error {
                            // After endAudio() iOS often ends with an error
                            // ("no speech" or a cancel) even though words were
                            // heard; those still count.
                            if self.heard.isEmpty {
                                self.finish(rejecting: ("No speech: \(error.localizedDescription)", "no-speech"))
                            } else {
                                self.finish(resolving: self.heard)
                            }
                        }
                    }
                }
                self.notifyListeners("audioStart", data: [:])
            } catch {
                self.tearDown()
                call.reject("Audio error: \(error.localizedDescription)", "audio-capture")
            }
        }
    }

    // Ends listening; the task then sends its final result (or an error,
    // in which case what was heard so far is used).
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopAudio()
            self.request?.endAudio()
            call.resolve()
        }
    }

    @objc func abort(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish(rejecting: ("Aborted", "aborted"))
            call.resolve()
        }
    }

    private func finish(resolving text: String) {
        guard let call = startCall else { return }
        startCall = nil
        tearDown()
        call.resolve(["matches": text.isEmpty ? [] : [text]])
    }

    private func finish(rejecting error: (String, String)) {
        let call = startCall
        startCall = nil
        tearDown()
        call?.reject(error.0, error.1)
    }

    private func stopAudio() {
        if audioEngine.isRunning { audioEngine.stop() }
        audioEngine.inputNode.removeTap(onBus: 0)
    }

    // Everything back to idle: no tap, no task, audio session released so
    // the next session (and anything else in the app) starts clean.
    private func tearDown() {
        sessionId = UUID()
        stopAudio()
        request?.endAudio()
        task?.cancel()
        request = nil
        task = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

// The app's bridge, so plugins that live in the app (not in a package)
// get registered. SceneDelegate uses this instead of CAPBridgeViewController.
class FlowtabBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(FlowtabSpeechPlugin())
    }
}
