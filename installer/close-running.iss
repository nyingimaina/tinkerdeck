; Closes this install's running programs before setup replaces them (the work is in close-running.ps1).
; Included by tinkerdeck.iss, which must call CloseRunningDone at ssPostInstall. Restart Manager is not
; used: it cannot close a console helper without a window, such as the `tdk mcp` an agent session starts.

[Files]
Source: "{#__DIR__}\close-running.ps1"; Flags: dontcopy

[Code]
var
  CloseRunningReached, CloseRunningMoved, CloseRunningSucceeded: Boolean;

function CloseRunningIsUpdate(): Boolean;
begin
  Result := ExpandConstant('{param:update|0}') = '1';
end;

function CloseRunning(Mode: string; var Report: string): Boolean;
var
  ResultCode: Integer;
  ReportFile: string;
  Text: AnsiString;
begin
  ExtractTemporaryFile('close-running.ps1');
  ReportFile := ExpandConstant('{tmp}\close-running.txt');
  DeleteFile(ReportFile);
  ResultCode := -1;
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\close-running.ps1') +
    '" -Mode ' + Mode + ' -Dir "' + ExpandConstant('{app}') + '" -Report "' + ReportFile + '"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
  Report := '';
  if LoadStringFromFile(ReportFile, Text) then
    Report := String(Text);
end;

// MsgBox is shown even with /SUPPRESSMSGBOXES, which the app's updater passes.
function CloseRunningAskRetry(Message: string): Boolean;
begin
#ifdef CloseRunningTest
  Result := False;
#else
  Result := False;
  if (not WizardSilent) or CloseRunningIsUpdate() then
    Result := MsgBox(Message + #13#10#13#10 + 'Close it, then press Retry. Cancel keeps your current version.',
      mbError, MB_RETRYCANCEL) = IDRETRY;
#endif
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Report: string;
begin
  Result := '';
  CloseRunningReached := True;
  if not (FileExists(ExpandConstant('{app}\tinkerdeck.exe')) or FileExists(ExpandConstant('{app}\tdk.exe'))
    or FileExists(ExpandConstant('{app}\lite-commander.exe'))) then
    exit;

  // run by hand: say what is about to be closed (an update was already confirmed in the app)
  if (not WizardSilent) and (not CloseRunning('Check', Report)) and (Report <> '') then
    if MsgBox('Tinkerdeck is in use:' + #13#10 + Report + #13#10#13#10 +
      'Setup will close these, and running terminals will stop. Continue?', mbConfirmation, MB_OKCANCEL) <> IDOK then
    begin
      Result := 'Setup was cancelled. Nothing was changed.';
      exit;
    end;

  while not CloseRunning('Prepare', Report) do
  begin
    if Report = '' then
      Report := 'Setup could not run Windows PowerShell to check what is running.';
    Result := 'Tinkerdeck could not be updated because this could not be closed:' + #13#10 + Report + #13#10 +
      'Nothing was changed.';
    Log(Result);
    if not CloseRunningAskRetry(Result) then
      exit;
    Result := '';
  end;
  CloseRunningMoved := True;
end;

procedure CloseRunningDone();
var
  Report: string;
begin
  CloseRunningSucceeded := True;
  if CloseRunningMoved then
    CloseRunning('Cleanup', Report);
end;

// An install that did not finish: put the old files back and, after a self-update, start the old app again.
procedure DeinitializeSetup();
var
  Report: string;
  ResultCode: Integer;
begin
  if CloseRunningSucceeded or (not CloseRunningReached) then
    exit;
  if CloseRunningMoved then
    CloseRunning('Restore', Report);
  if CloseRunningIsUpdate() and FileExists(ExpandConstant('{app}\tinkerdeck.exe')) then
    ExecAsOriginalUser(ExpandConstant('{app}\tinkerdeck.exe'), '', '', SW_SHOWNORMAL, ewNoWait, ResultCode);
end;
