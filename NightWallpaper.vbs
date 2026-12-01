Set fso = CreateObject("Scripting.FileSystemObject")
Set WshShell = CreateObject("WScript.Shell")

strDir = fso.GetParentFolderName(WScript.ScriptFullName)
strMain = fso.BuildPath(strDir, "main.py")
WshShell.CurrentDirectory = strDir

On Error Resume Next
WshShell.Run "py -3w """ & strMain & """ --wallpaper", 0, False
If Err.Number <> 0 Then
    Err.Clear
    WshShell.Run "pythonw """ & strMain & """ --wallpaper", 0, False
End If
On Error GoTo 0
