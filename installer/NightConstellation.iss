; Night Constellation — Inno Setup 6 Installer Script
#ifndef AppVersion
  #define AppVersion "2.0.0"
#endif

[Setup]
AppId={{8F6C2C7D-4C1B-4A72-9D19-5E2B4F9A1C12}
AppName=Night Constellation
AppVersion={#AppVersion}
AppPublisher=Orhan Doğan Kaplan
AppPublisherURL=https://github.com/orhandogankaplan/night-constellation
AppSupportURL=https://github.com/orhandogankaplan/night-constellation/releases
DefaultDirName={autopf}\Night Constellation
DefaultGroupName=Night Constellation
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=NightConstellation-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\NightConstellation.exe

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
turkish.TaskDesktop=Masaüstü kısayolu oluştur
english.TaskDesktop=Create Desktop shortcut
turkish.TaskStartup=Windows ile başlat (--wallpaper)
english.TaskStartup=Start with Windows (--wallpaper)
turkish.TaskScr=Ekran koruyucu olarak kur (System32 — Yönetici izni gerektirir)
english.TaskScr=Install as Windows Screensaver (System32 — Requires Administrator)
turkish.ScrNeedsAdmin=Ekran koruyucuyu System32'ye kopyalamak için kurulumu Yönetici olarak çalıştırın veya bu görevin işaretini kaldırın.
english.ScrNeedsAdmin=Please run the installer as Administrator to copy the screensaver to System32, or uncheck this task.
turkish.UninstallDeleteData=~/.night-constellation içindeki ayarlarınız, loglarınız ve dinleme geçmişiniz de silinsin mi?
english.UninstallDeleteData=Do you also want to delete your settings, logs, and listening history in ~/.night-constellation?

[Tasks]
Name: "desktopicon"; Description: "{cm:TaskDesktop}"; Flags: unchecked
Name: "startup"; Description: "{cm:TaskStartup}"; Flags: unchecked
Name: "installscr"; Description: "{cm:TaskScr}"; Flags: unchecked

[Files]
Source: "..\dist\NightConstellation\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\dist\NightConstellation.scr"; DestDir: "{sys}"; Tasks: installscr; Flags: ignoreversion

[Icons]
Name: "{group}\Night Constellation"; Filename: "{app}\NightConstellation.exe"
Name: "{group}\Night Constellation (Live Wallpaper)"; Filename: "{app}\NightConstellation.exe"; Parameters: "--wallpaper"
Name: "{group}\{cm:UninstallProgram,Night Constellation}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Night Constellation"; Filename: "{app}\NightConstellation.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "NightConstellation"; ValueData: """{app}\NightConstellation.exe"" --wallpaper"; Flags: uninsdeletevalue; Tasks: startup

[Code]
function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpSelectTasks) and WizardIsTaskSelected('installscr') and (not IsAdminInstallMode) then
  begin
    MsgBox(CustomMessage('ScrNeedsAdmin'), mbError, MB_OK);
    Result := False;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{%USERPROFILE}\.night-constellation');
    if DirExists(DataDir) then
    begin
      if MsgBox(CustomMessage('UninstallDeleteData'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        DelTree(DataDir, True, True, True);
      end;
    end;
  end;
end;
