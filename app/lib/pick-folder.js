'use strict';

// The system's own folder window, for when the app runs in a browser (a web page is never told a
// folder's path). The desktop app asks Electron instead.

const { execFile } = require('child_process');

// Explorer's folder window. The one .NET offers here is the old tree, so this asks Windows directly.
// The invisible owner form brings it in front of the browser.
const WINDOWS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class OpenDialog {}
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IItem {
  void BindToHandler(); void GetParent();
  void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDialog {
  [PreserveSig] int Show(IntPtr owner);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint options); void GetOptions(out uint options);
  void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  void SetOkButtonLabel(); void SetFileNameLabel();
  void GetResult(out IItem item);
}
public static class Picker {
  public static string Pick(IntPtr owner, string title) {
    var d = (IDialog)new OpenDialog();
    uint options; d.GetOptions(out options);
    d.SetOptions(options | 0x20 | 0x40); // folders only, and only real ones
    d.SetTitle(title);
    if (d.Show(owner) != 0) return "";
    IItem item; string path;
    d.GetResult(out item); item.GetDisplayName(0x80058000, out path);
    return path;
  }
}
'@
$owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; FormBorderStyle = 'None'; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }
$owner.Show(); $owner.Activate()
[Console]::Write([Picker]::Pick($owner.Handle, 'Open a robot project'))
$owner.Close()
`;

const MAC = `activate
try
  POSIX path of (choose folder with prompt "Open a robot project")
on error number -128
  ""
end try`;

function command() {
  if (process.platform === 'win32') {
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(WINDOWS, 'utf16le').toString('base64')]];
  }
  if (process.platform === 'darwin') return ['osascript', ['-e', MAC]];
  return ['zenity', ['--file-selection', '--directory', '--title=Open a robot project']];
}

let open = null; // one window at a time

// -> the folder's full path, or null if the person cancelled
function pickFolder() {
  open ||= new Promise((resolve, reject) => {
    const [file, args] = command();
    execFile(file, args, { windowsHide: true }, (err, out) => {
      const cancelled = err && file === 'zenity' && err.code === 1;
      if (err && !cancelled) reject(new Error('Could not open the folder window.'));
      else resolve(out.trim() || null);
    });
  }).finally(() => { open = null; });
  return open;
}

module.exports = { pickFolder };
