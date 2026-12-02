; Extra uninstall steps for Unix (included by electron-builder, see "nsis.include" in package.json).
; Runs only on a real uninstall, not when an update replaces the old version.
;  - Deletes Unix's own copy of Ollama (%APPDATA%\Unix\runtime, about 2 GB).
;  - Asks (default: No) whether to delete the models folder, which can be 40+ GB. The app writes that
;    folder's path to uninstall-models-dir.txt only when no other Ollama install uses it.
;  - Settings and chats are kept.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\Unix\runtime"

    IfFileExists "$APPDATA\Unix\uninstall-models-dir.txt" 0 unix_models_done
    FileOpen $0 "$APPDATA\Unix\uninstall-models-dir.txt" r
    FileReadUTF16LE $0 $1
    FileClose $0
    StrCmp $1 "" unix_models_done
    IfFileExists "$1\blobs\*.*" 0 unix_models_done
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete the AI models Unix downloaded?$\r$\n$\r$\n$1$\r$\n$\r$\nThey can take up a lot of space. Choose No to keep them, for example to reinstall Unix later." /SD IDNO IDNO unix_models_done
    RMDir /r "$1"
    Delete "$APPDATA\Unix\uninstall-models-dir.txt"
    unix_models_done:
  ${endIf}
!macroend
