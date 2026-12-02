!macro customInstall
  ; Remove qualquer pasta legada resources\app (de versões antigas sem asar),
  ; pois o Electron carrega resources\app\main.js antes de resources\app.asar se a pasta existir.
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$PROGRAMFILES64\Furana\resources\app"
  RMDir /r "$PROGRAMFILES\Furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\Furana\resources\app"

  ; Instala o Microsoft Visual C++ Redistributable 2015-2022 x64 caso ainda não esteja presente
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  ${If} $0 != 1
    IfFileExists "$INSTDIR\resources\deps\vc_redist.x64.exe" 0 +2
      ExecWait '"$INSTDIR\resources\deps\vc_redist.x64.exe" /install /quiet /norestart'
  ${EndIf}
!macroend
