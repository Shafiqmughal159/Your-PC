# Your PC AI Assistant

The AI Assistant is part of the standalone Your PC application. It uses the paired Windows Agent and the local Ollama service on the same Windows PC.

## Supported in this first release

- Typed chat in the Your PC dashboard.
- Voice-to-text instructions in the Android app through Android SpeechRecognizer (microphone permission is requested only when Voice is tapped).
- Browser actions: open a URL or launch a Google search in Chrome.
- Allow-listed app launch: Chrome, Calculator, Notepad, and Task Manager.
- Read-only PC status summary.
- Lock workstation.
- Restart and shutdown require a separate confirmation instruction.

## Local model

Configure YOURPC_OLLAMA_URL and YOURPC_OLLAMA_MODEL in .env. Defaults are http://127.0.0.1:11434 and qwen2.5:0.5b. The model runs locally and does not require an external AI API key. It is a small model; natural-language PC actions are therefore mapped by deterministic allow-listed intent handlers, not by model-generated shell commands.

## Safety boundaries

- The AI cannot generate or execute arbitrary CMD/PowerShell commands.
- Website destinations must be HTTP or HTTPS URLs.
- Restart and shutdown require a separate explicit confirmation.
- Browser browsing currently opens the requested site or Google search in Chrome. Reading page contents, clicking arbitrary page controls, filling forms, and authenticated web transactions are not included in this initial implementation.
- Android voice input uses the device's speech-recognition service. Speech-to-text availability and language support depend on the Android device and its configured recognition provider.
- The AI Assistant communicates through the authenticated Your PC relay and only targets the currently paired PC. It does not connect to Shafiq AI services or share its runtime.
