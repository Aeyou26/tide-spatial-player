; Compile with Inno Setup 7:
; ISCC.exe /DStageRoot=<staged program files> /DOutputRoot=<destination> tide-installer.iss
#ifndef StageRoot
  #error Specify /DStageRoot with the directory containing Tide.exe and resources.
#endif
#ifndef OutputRoot
  #error Specify /DOutputRoot with the installer output directory.
#endif
#ifndef TideVersion
  #define TideVersion "1.0.0"
#endif
#if !FileExists(AddBackslash(StageRoot) + "Tide.exe")
  #error StageRoot does not contain Tide.exe.
#endif
#if !FileExists(AddBackslash(StageRoot) + "resources\app.asar")
  #error StageRoot does not contain resources\app.asar.
#endif

[Setup]
AppId=Tide.LocalSpatialPlayer
AppName=潮声
AppVersion={#TideVersion}
AppPublisher=潮声
DefaultDirName={localappdata}\Programs\Tide
DisableDirPage=no
UsePreviousAppDir=yes
DefaultGroupName=潮声
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
MinVersion=10.0
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern dynamic
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll,*.asar
RestartApplications=no
UninstallDisplayIcon={app}\Tide.exe
OutputDir={#OutputRoot}
OutputBaseFilename=Tide-Setup-x64
DiskSpanning=no
Compression=lzma2/fast
SolidCompression=yes

[Languages]
Name: "zh_cn"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#AddBackslash(StageRoot)}*"; DestDir: "{app}"; Excludes: "tide-storage.json,app.asar.backup,app.asar.next,unins*.exe,unins*.dat,unins*.msg"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\潮声"; Filename: "{app}\Tide.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\潮声"; Filename: "{app}\Tide.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Tide.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,潮声}"; Flags: nowait postinstall skipifsilent
