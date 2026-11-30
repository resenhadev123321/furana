!macro customInstall
  ; Remove qualquer pasta legada resources\app (de versões antigas sem asar),
  ; pois o Electron carrega resources\app\main.js antes de resources\app.asar se a pasta existir.
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$PROGRAMFILES64\Furana\resources\app"
  RMDir /r "$PROGRAMFILES\Furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\furana\resources\app"
  RMDir /r "$LOCALAPPDATA\Programs\Furana\resources\app"
!macroend
