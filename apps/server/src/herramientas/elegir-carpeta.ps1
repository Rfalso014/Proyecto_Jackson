param([string]$Titulo = "Elige la carpeta", [string]$Inicial = "", [switch]$SoloProbar)
# Abre el selector de carpetas de Windows (el del Explorador, como «Seleccionar carpeta» de cualquier programa)
# y escribe la carpeta elegida. Si se cancela no escribe nada. Lo usa la app en «Bot ERP» → Cambiar carpeta.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class DialogoAbrir {}
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem {
  void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
  void GetParent(out IShellItem ppsi);
  void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
  void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
  void Compare(IShellItem psi, uint hint, out int piOrder);
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes(uint c, IntPtr f);
  void SetFileTypeIndex(uint i);
  void GetFileTypeIndex(out uint i);
  void Advise(IntPtr e, out uint c);
  void Unadvise(uint c);
  void SetOptions(uint fos);
  void GetOptions(out uint fos);
  void SetDefaultFolder(IShellItem psi);
  void SetFolder(IShellItem psi);
  void GetFolder(out IShellItem psi);
  void GetCurrentSelection(out IShellItem psi);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string n);
  void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string n);
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t);
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
  void GetResult(out IShellItem psi);
}
public static class SelectorCarpeta {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string ruta, IntPtr pbc, ref Guid riid, out IShellItem item);
  public static string Elegir(IntPtr dueno, string titulo, string inicial) {
    IFileDialog d = (IFileDialog)new DialogoAbrir();
    d.SetOptions(0x20 | 0x40 | 0x800);   // solo carpetas · del sistema de archivos · que exista
    d.SetTitle(titulo);
    d.SetOkButtonLabel("Usar esta carpeta");
    if (!string.IsNullOrEmpty(inicial) && System.IO.Directory.Exists(inicial)) {
      Guid g = typeof(IShellItem).GUID; IShellItem item;
      SHCreateItemFromParsingName(inicial, IntPtr.Zero, ref g, out item);
      d.SetFolder(item);
    }
    int hr = d.Show(dueno);
    if (hr == unchecked((int)0x800704C7)) return null;   // cancelado
    if (hr != 0) throw new Exception("El selector de carpetas no se pudo abrir (código " + hr.ToString("X") + ").");
    IShellItem r; d.GetResult(out r);
    string ruta; r.GetDisplayName(0x80058000, out ruta);   // SIGDN_FILESYSPATH
    return ruta;
  }
}
"@
if ($SoloProbar) { "ok"; exit 0 }
# una ventana invisible siempre encima, para que el selector salga delante de todo
$dueno = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = "CenterScreen"; Width = 1; Height = 1 }
$dueno.Show(); $dueno.Activate()
try {
  $ruta = [SelectorCarpeta]::Elegir($dueno.Handle, $Titulo, $Inicial)
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  if ($ruta) { $ruta }
} finally { $dueno.Close() }
