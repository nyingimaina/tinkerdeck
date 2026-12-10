; Throwaway installer used only by close-running.tests.ps1: it runs the real close-running code
; against a temp folder. No shortcuts, no registry, no uninstaller. Dialogs answer "Cancel".
#define CloseRunningTest

[Setup]
AppId=TinkerdeckCloseRunningTest
AppName=Close running test
AppVersion=0
DefaultDirName={tmp}\unused
CreateAppDir=yes
Uninstallable=no
PrivilegesRequired=lowest
CloseApplications=no
OutputBaseFilename=harness
Compression=none

[Files]
Source: "{#Payload}\tinkerdeck.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\tdk.exe"; DestDir: "{app}"; Flags: ignoreversion

#include "..\installer\close-running.iss"

[Code]
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then CloseRunningDone;
end;
