!macro customInstall
  ; Remove qualquer pasta legada resources\app (de versões antigas sem asar),
  ; pois o Electron carrega resources\app\main.js antes de resources\app.asar se a pasta existir.
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$PROGRAMFILES64\Furana\resources\app"
  RMDir /r "$PROGRAMFILES\Furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\Furana\resources\app"

  ; Instala todas as dependências necessárias no Windows (Visual C++ Redist x64, Obsidian + cofre inicial, Git)
  IfFileExists "$INSTDIR\resources\deps\instalar-apps-win.ps1" 0 fallback_vcredist
    DetailPrint "Instalando dependências e aplicativos necessários (Visual C++, Obsidian)..."
    nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\deps\instalar-apps-win.ps1" -DepsDir "$INSTDIR\resources\deps"'
    Goto done_deps

  fallback_vcredist:
    SetRegView 64
    ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
    ${If} $0 != 1
      IfFileExists "$INSTDIR\resources\deps\vc_redist.x64.exe" 0 +2
        ExecWait '"$INSTDIR\resources\deps\vc_redist.x64.exe" /install /quiet /norestart'
    ${EndIf}

  done_deps:
!macroend
