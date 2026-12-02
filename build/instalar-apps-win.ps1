# Furana (Windows) — instalador automático de dependências e apps complementares
# Executado silenciosamente pelo instalador NSIS da Furana.
# Nunca falha a instalação principal se o computador estiver offline.
param(
  [string]$DepsDir = ""
)

$ErrorActionPreference = "SilentlyContinue"
$ProgressPreference = "SilentlyContinue"
$LogFile = Join-Path $env:TEMP "furana-install-deps.log"

function Log($msg) {
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  Add-Content -Path $LogFile -Value "[$ts] $msg" -ErrorAction SilentlyContinue
}

Log "=== Iniciando instalação de dependências da Furana (DepsDir=$DepsDir) ==="

# 1. Microsoft Visual C++ Redistributable 2015-2022 (x64)
try {
  $vcInstalled = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" -Name "Installed" -ErrorAction SilentlyContinue).Installed
  if ($vcInstalled -ne 1) {
    $vcExe = Join-Path $DepsDir "vc_redist.x64.exe"
    if (Test-Path $vcExe) {
      Log "Instalando Visual C++ Redistributable x64..."
      Start-Process -FilePath $vcExe -ArgumentList "/install", "/quiet", "/norestart" -Wait -WindowStyle Hidden
      Log "Visual C++ Redistributable x64 concluído."
    }
  } else {
    Log "Visual C++ Redistributable x64 já instalado."
  }
} catch {
  Log "Aviso VC++ Redist: $($_.Exception.Message)"
}

# 2. Obsidian (notas, agenda, tarefas e mapas sincronizados)
function ObsidianPresente {
  $cands = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Obsidian\Obsidian.exe"),
    (Join-Path $env:LOCALAPPDATA "Obsidian\Obsidian.exe"),
    (Join-Path $env:ProgramFiles "Obsidian\Obsidian.exe")
  )
  foreach ($p in $cands) { if ($p -and (Test-Path $p)) { return $true } }
  return $false
}

try {
  if (-not (ObsidianPresente)) {
    Log "Obsidian não encontrado. Iniciando instalação..."
    $instalou = $false
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
      Log "Tentando instalar Obsidian via winget..."
      $p = Start-Process -FilePath $winget.Source -ArgumentList "install", "--id", "Obsidian.Obsidian", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements" -Wait -PassThru -WindowStyle Hidden
      if ($p -and $p.ExitCode -eq 0 -and (ObsidianPresente)) {
        $instalou = $true
        Log "Obsidian instalado via winget."
      }
    }
    if (-not $instalou) {
      Log "Baixando instalador oficial do Obsidian..."
      $obsSetup = Join-Path $env:TEMP "Obsidian-Setup.exe"
      $obsUrl = "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/Obsidian-1.15.1.exe"
      try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curl) {
          Start-Process -FilePath $curl.Source -ArgumentList "-L", "-s", "--max-time", "240", "-o", $obsSetup, $obsUrl -Wait -WindowStyle Hidden
        } else {
          Invoke-WebRequest -Uri $obsUrl -OutFile $obsSetup -UseBasicParsing -TimeoutSec 240
        }
        if ((Test-Path $obsSetup) -and ((Get-Item $obsSetup).Length -gt 20MB)) {
          Log "Executando instalador silencioso do Obsidian..."
          Start-Process -FilePath $obsSetup -ArgumentList "/S" -Wait -WindowStyle Hidden
          Log "Obsidian instalado com sucesso."
        }
        Remove-Item $obsSetup -Force -ErrorAction SilentlyContinue
      } catch {
        Log "Aviso download Obsidian: $($_.Exception.Message)"
      }
    }
  } else {
    Log "Obsidian já instalado."
  }
} catch {
  Log "Aviso Obsidian: $($_.Exception.Message)"
}

# 3. Criar cofre inicial do Obsidian (Documentos\Furana Vault) se ainda não existir nenhum cofre
try {
  $obsCfgDir = Join-Path $env:APPDATA "obsidian"
  $obsCfgFile = Join-Path $obsCfgDir "obsidian.json"
  $precisaCofre = $true
  if (Test-Path $obsCfgFile) {
    $j = Get-Content $obsCfgFile -Raw | ConvertFrom-Json -ErrorAction SilentlyContinue
    if ($j -and $j.vaults) {
      foreach ($prop in $j.vaults.PSObject.Properties) {
        if ($prop.Value.path -and (Test-Path $prop.Value.path)) { $precisaCofre = $false; break }
      }
    }
  }
  if ($precisaCofre) {
    $docs = [Environment]::GetFolderPath("MyDocuments")
    if (-not $docs) { $docs = Join-Path $env:USERPROFILE "Documents" }
    $vault = Join-Path $docs "Furana Vault"
    New-Item -ItemType Directory -Path (Join-Path $vault ".obsidian") -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $vault "Furana\Notas") -Force | Out-Null
    New-Item -ItemType Directory -Path $obsCfgDir -Force | Out-Null
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $cfgObj = @{ vaults = @{ furana01 = @{ path = $vault; ts = $ts; open = $true } } }
    $cfgObj | ConvertTo-Json -Depth 4 -Compress | Set-Content -Path $obsCfgFile -Encoding UTF8
    Log "Cofre inicial do Obsidian criado em $vault"
  }
} catch {
  Log "Aviso cofre Obsidian: $($_.Exception.Message)"
}

# 4. Git for Windows (útil para ferramentas do OpenCode e agentes)
try {
  $git = Get-Command git -ErrorAction SilentlyContinue
  if (-not $git -and -not (Test-Path "C:\Program Files\Git\cmd\git.exe")) {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
      Log "Instalando Git via winget..."
      Start-Process -FilePath $winget.Source -ArgumentList "install", "--id", "Git.Git", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements" -Wait -WindowStyle Hidden
      Log "Git concluído."
    }
  } else {
    Log "Git já instalado."
  }
} catch {
  Log "Aviso Git: $($_.Exception.Message)"
}

Log "=== Fim da instalação de dependências ==="
exit 0
