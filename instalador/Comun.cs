// Lo que comparten el panel y el instalador: cifrado, credenciales de Windows, GitHub, aplicar paquetes y el servidor.
// Basado en el instalador del proyecto de Luis. C# 5 (el compilador que trae Windows): sin $"", sin ?. y sin out var.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Asistente
{
    static class Ajustes
    {
        public const string Nombre = "Asistente de Compras";
        public const string Repo = "Rfalso014/Proyecto_Jackson";
        public const string Rama = "update";
        public const string RutaPaquete = "paquete/asistente.pkg";
        public const string CredToken = "AsistenteCompras/GitHubToken";
        public const string CredAdminBd = "AsistenteCompras/PostgresAdmin";
        public const int PuertoPorDefecto = 5180;
        public const string RecursoPaquete = "Asistente.paquete";
        public const string ReglaFirewall = "Asistente de Compras (puerto {0})";
        public const string VersionNode = "24.19.0";
        public const string Exe = "AsistentePanel.exe";
    }

    /// <summary>El paquete es un .zip con el programa y su version.json. Va dentro de InstalarAsistente.exe (sin clave)
    /// y también en la rama `update` de GitHub, para «Actualizar» en las PC que tengan acceso.</summary>
    static class Paquete
    {
        /// <summary>El paquete que trae dentro este mismo .exe (el instalador). null si se compiló sin él.</summary>
        public static byte[] Incluido()
        {
            using (var s = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream(Ajustes.RecursoPaquete))
            {
                if (s == null) return null;
                using (var ms = new MemoryStream()) { s.CopyTo(ms); return ms.ToArray(); }
            }
        }

        /// <summary>Lee un paquete de un archivo: el asistente.pkg o un InstalarAsistente.exe (saca el que trae dentro, sin ejecutarlo).</summary>
        public static byte[] DeArchivo(string ruta)
        {
            var d = File.ReadAllBytes(ruta);
            if (d.Length < 2 || d[0] != (byte)'M' || d[1] != (byte)'Z') return d;
            System.Reflection.Assembly a;
            try { a = System.Reflection.Assembly.ReflectionOnlyLoad(d); }
            catch (Exception) { throw new InvalidDataException("Ese .exe no es el instalador del Asistente de Compras."); }
            using (var s = a.GetManifestResourceStream(Ajustes.RecursoPaquete))
            {
                if (s == null) throw new InvalidDataException("Ese .exe no trae el programa dentro: elige el InstalarAsistente.exe nuevo.");
                using (var ms = new MemoryStream()) { s.CopyTo(ms); return ms.ToArray(); }
            }
        }

        public static byte[] Comprobar(byte[] p)
        {
            if (p == null || p.Length < 22 || p[0] != (byte)'P' || p[1] != (byte)'K')
                throw new InvalidDataException("Lo descargado no es un paquete del Asistente de Compras. No se aplicó nada.");
            Aplicacion.LeerManifiesto(p);
            return p;
        }
    }

    /// <summary>Administrador de credenciales de Windows: el token de GitHub no va a ningún archivo.</summary>
    static class Credenciales
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct CREDENTIAL
        {
            public int Flags; public int Type; public string TargetName; public string Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
            public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
        }
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredWriteW(ref CREDENTIAL c, int flags);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredReadW(string target, int type, int flags, out IntPtr c);
        [DllImport("advapi32.dll")] static extern void CredFree(IntPtr c);

        public static void Guardar(string destino, string valor)
        {
            var b = Encoding.Unicode.GetBytes(valor);
            var mem = Marshal.AllocHGlobal(b.Length);
            try
            {
                Marshal.Copy(b, 0, mem, b.Length);
                var c = new CREDENTIAL { Type = 1, TargetName = destino, CredentialBlobSize = b.Length, CredentialBlob = mem, Persist = 2, UserName = "asistente" };
                if (!CredWriteW(ref c, 0)) throw new IOException("No se pudo guardar en el Administrador de credenciales (" + Marshal.GetLastWin32Error() + ").");
            }
            finally { Marshal.FreeHGlobal(mem); }
        }

        public static string Leer(string destino)
        {
            IntPtr p;
            if (!CredReadW(destino, 1, 0, out p)) return null;
            try
            {
                var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
                return c.CredentialBlobSize == 0 ? "" : Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
            }
            finally { CredFree(p); }
        }
    }

    static class Procesos
    {
        /// <summary>Ejecuta sin ventana y va pasando cada línea a `log`. Devuelve el código de salida (-1 si se agotó el tiempo).</summary>
        public static int Correr(string exe, string args, string cwd, Action<string> log, int ms, IDictionary<string, string> entorno, string entrada)
        {
            var si = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true, WorkingDirectory = cwd ?? Environment.CurrentDirectory, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            si.EnvironmentVariables["PYTHONUTF8"] = "1";
            if (entorno != null) foreach (var kv in entorno) si.EnvironmentVariables[kv.Key] = kv.Value;
            using (var p = new Process { StartInfo = si })
            {
                DataReceivedEventHandler h = (s, e) => { if (e.Data != null && log != null) log(e.Data); };
                p.OutputDataReceived += h; p.ErrorDataReceived += h;
                p.Start(); p.BeginOutputReadLine(); p.BeginErrorReadLine();
                if (entrada != null) p.StandardInput.Write(entrada);
                p.StandardInput.Close();
                if (!p.WaitForExit(ms)) { try { p.Kill(); } catch { } return -1; }
                p.WaitForExit();
                return p.ExitCode;
            }
        }

        public static string Salida(string exe, string args, string cwd, int ms, IDictionary<string, string> entorno, string entrada)
        {
            var sb = new StringBuilder();
            try { Correr(exe, args, cwd, l => { lock (sb) sb.AppendLine(l); }, ms, entorno, entrada); }
            catch (Exception) { return ""; }
            return sb.ToString();
        }

        /// <summary>Firma digital válida de `firmante` (lo que se descarga de internet no se ejecuta sin esto).</summary>
        public static void ComprobarFirma(string archivo, string nombre, string firmante, Action<string> log)
        {
            var orden = "-NoProfile -NonInteractive -Command \"$s=Get-AuthenticodeSignature -LiteralPath '" + archivo.Replace("'", "''") + "'; $s.Status.ToString(); $s.SignerCertificate.Subject\"";
            var salida = Salida("powershell.exe", orden, null, 120000, null, null);
            if (!salida.StartsWith("Valid") || salida.IndexOf(firmante, StringComparison.OrdinalIgnoreCase) < 0)
                throw new IOException("La firma digital de " + nombre + " no es válida o no es de " + firmante + ". No se usó.");
            log("Firma digital de " + firmante + " comprobada.");
        }
    }

    static class GitHub
    {
        static string Url() { return "https://api.github.com/repos/" + Ajustes.Repo + "/contents/" + Ajustes.RutaPaquete + "?ref=" + Ajustes.Rama; }

        static byte[] Bajar(string token)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var r = (HttpWebRequest)WebRequest.Create(Url());
            r.UserAgent = "AsistenteCompras-Panel"; r.Accept = "application/vnd.github.raw"; r.Timeout = 120000; r.ReadWriteTimeout = 120000;
            if (!string.IsNullOrEmpty(token)) r.Headers["Authorization"] = "Bearer " + token;
            using (var resp = r.GetResponse())
            using (var s = resp.GetResponseStream())
            using (var ms = new MemoryStream()) { s.CopyTo(ms); return ms.ToArray(); }
        }

        static bool SinPermiso(WebException e)
        {
            var r = e.Response as HttpWebResponse;
            return r != null && (r.StatusCode == HttpStatusCode.NotFound || r.StatusCode == HttpStatusCode.Unauthorized || r.StatusCode == HttpStatusCode.Forbidden);
        }

        /// <summary>El inicio de sesión de Git de esta PC, si lo hay. Se usa solo en memoria y sin abrir ventanas.</summary>
        static string TokenDeGit()
        {
            var entorno = new Dictionary<string, string> { { "GIT_TERMINAL_PROMPT", "0" }, { "GCM_INTERACTIVE", "never" } };
            var o = Procesos.Salida("git", "credential fill", null, 15000, entorno, "protocol=https\nhost=github.com\n\n");
            foreach (var l in o.Split('\n')) if (l.StartsWith("password=")) return l.Substring(9).Trim();
            return null;
        }

        static IOException Explicar(WebException e)
        {
            var r = e.Response as HttpWebResponse;
            if (r != null && r.StatusCode == HttpStatusCode.Unauthorized)
                return new IOException("GitHub no acepta ese token: puede estar vencido, borrado o mal copiado.");
            if (r != null && (r.StatusCode == HttpStatusCode.NotFound || r.StatusCode == HttpStatusCode.Forbidden))
                return new IOException("Ese token no tiene acceso al repositorio " + Ajustes.Repo + ". Al crearlo, elige ese repositorio y el permiso «Contents: Read-only».");
            return new IOException("No se pudo conectar con GitHub (" + e.Message + "). Revisa la conexión a internet.");
        }

        /// <summary>Acepta el token pegado (con comillas, espacios o texto alrededor) o la ruta de un .txt que lo tenga.</summary>
        public static string LimpiarToken(string t)
        {
            t = (t ?? "").Replace("\uFEFF", "").Replace("\u200B", "").Trim().Trim('"', '\'', '\u201C', '\u201D', '\u00AB', '\u00BB').Trim();
            if (t.Length > 0 && t.Length < 260 && t.IndexOfAny(Path.GetInvalidPathChars()) < 0)
                try { if (File.Exists(t)) t = File.ReadAllText(t); } catch (Exception) { }
            var m = System.Text.RegularExpressions.Regex.Match(t, @"github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}");
            if (m.Success) return m.Value;
            t = t.Trim();
            if (t.Length == 0) throw new InvalidDataException("Falta el token de GitHub.");
            if (t.Length < 20 || System.Text.RegularExpressions.Regex.IsMatch(t, @"\s"))
                throw new InvalidDataException("Eso no parece un token de GitHub (empiezan por github_pat_ o ghp_).");
            return t;
        }

        /// <summary>Comprueba que el token entra al repositorio, sin bajar el paquete.</summary>
        public static void ProbarToken(string token)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var r = (HttpWebRequest)WebRequest.Create("https://api.github.com/repos/" + Ajustes.Repo);
            r.UserAgent = "AsistenteCompras-Panel"; r.Accept = "application/vnd.github+json"; r.Timeout = 30000;
            r.Headers["Authorization"] = "Bearer " + token;
            try { using (r.GetResponse()) { } }
            catch (WebException e) { throw Explicar(e); }
        }

        public static byte[] BajarConToken(string token)
        {
            try { return Bajar(token); }
            catch (WebException e) { throw Explicar(e); }
        }

        /// <summary>¿Hay en esta PC un token guardado o un inicio de sesión de Git? (No dice si sirve.)</summary>
        public static bool HayAcceso() { return !string.IsNullOrEmpty(Credenciales.Leer(Ajustes.CredToken)) || !string.IsNullOrEmpty(TokenDeGit()); }

        /// <summary>Prueba el token guardado en esta PC y el inicio de sesión de Git; `pedirToken` se llama solo si ninguno sirve.</summary>
        public static byte[] BajarPaquete(Func<string> pedirToken)
        {
            var candidatos = new List<Func<string>> { () => Credenciales.Leer(Ajustes.CredToken), TokenDeGit };
            foreach (var c in candidatos)
            {
                var t = c();
                if (string.IsNullOrEmpty(t)) continue;
                try { return Bajar(t); }
                catch (WebException e) { if (!SinPermiso(e)) throw Explicar(e); }
            }
            var nuevo = pedirToken == null ? null : pedirToken();
            if (string.IsNullOrWhiteSpace(nuevo)) throw new IOException("Hace falta un token de GitHub con acceso de lectura al repositorio " + Ajustes.Repo + ".");
            nuevo = LimpiarToken(nuevo);
            var d = BajarConToken(nuevo);
            Credenciales.Guardar(Ajustes.CredToken, nuevo);
            return d;
        }
    }

    class Manifiesto
    {
        public string Version;
        public List<string> Gestionados;

        public static Manifiesto Leer(string json)
        {
            var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
            return new Manifiesto { Version = (string)d["version"], Gestionados = ((System.Collections.ArrayList)d["gestionados"]).Cast<string>().ToList() };
        }
    }

    /// <summary>Cambia solo lo que el paquete dice gestionar. Los datos, los respaldos, .env, Node y las librerías nunca se tocan aquí.</summary>
    class Aplicacion
    {
        readonly string raiz; readonly string temporal; readonly string previo;
        readonly List<string> hechos = new List<string>();
        public Manifiesto Manifiesto;
        public bool RequisitosCambiaron;

        public Aplicacion(string raiz)
        {
            this.raiz = raiz;
            temporal = Path.Combine(raiz, ".actualizacion");
            previo = Path.Combine(temporal, "anterior_" + DateTime.Now.ToString("yyyyMMdd_HHmmss"));
        }

        public static string LeerVersionLocal(string raiz)
        {
            var f = Path.Combine(raiz, "version.json");
            try { return File.Exists(f) ? Manifiesto.Leer(File.ReadAllText(f, Encoding.UTF8)).Version : null; }
            catch (Exception) { return null; }
        }

        public static Manifiesto LeerManifiesto(byte[] zip)
        {
            using (var ms = new MemoryStream(zip))
            using (var z = new ZipArchive(ms, ZipArchiveMode.Read))
            {
                var e = z.GetEntry("version.json");
                if (e == null) throw new InvalidDataException("El paquete no trae version.json.");
                using (var r = new StreamReader(e.Open(), Encoding.UTF8)) return Manifiesto.Leer(r.ReadToEnd());
            }
        }

        static readonly string[] Protegidas = { "data", "respaldos", "logs", "node", "node_modules", ".env", "bot/.venv", ".actualizacion", "panel.ini" };

        static void ComprobarRuta(string g)
        {
            var n = g.Replace('\\', '/').ToLowerInvariant().TrimEnd('/');
            if (n.Contains("..") || Path.IsPathRooted(g) || n == "" || Protegidas.Any(p => n == p || n.StartsWith(p + "/") || p.StartsWith(n + "/")))
                throw new InvalidDataException("El paquete quiere tocar una ruta protegida: " + g);
        }

        public void Aplicar(byte[] zip)
        {
            Manifiesto = LeerManifiesto(zip);
            foreach (var g in Manifiesto.Gestionados) ComprobarRuta(g);
            var nuevo = Path.Combine(temporal, "nuevo");
            if (Directory.Exists(nuevo)) Directory.Delete(nuevo, true);
            Directory.CreateDirectory(nuevo);
            var baseNueva = Path.GetFullPath(nuevo) + Path.DirectorySeparatorChar;
            using (var ms = new MemoryStream(zip))
            using (var z = new ZipArchive(ms, ZipArchiveMode.Read))
                foreach (var e in z.Entries)
                {
                    var d = Path.GetFullPath(Path.Combine(nuevo, e.FullName));
                    if (!d.StartsWith(baseNueva, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Ruta inválida en el paquete: " + e.FullName);
                    if (e.FullName.EndsWith("/")) { Directory.CreateDirectory(d); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(d));
                    e.ExtractToFile(d, true);
                }
            var lockViejo = Path.Combine(raiz, "package-lock.json");
            RequisitosCambiaron = !File.Exists(lockViejo) || !File.ReadAllBytes(lockViejo).SequenceEqual(File.ReadAllBytes(Path.Combine(nuevo, "package-lock.json")));
            foreach (var g in Manifiesto.Gestionados.Concat(new[] { "version.json" }))
            {
                var rel = g.Replace('/', Path.DirectorySeparatorChar);
                var origen = Path.Combine(nuevo, rel); var destino = Path.Combine(raiz, rel); var copia = Path.Combine(previo, rel);
                if (!File.Exists(origen) && !Directory.Exists(origen)) throw new InvalidDataException("El paquete no trae " + g + ".");
                hechos.Add(rel);
                Mover(destino, copia);
                Mover(origen, destino);
            }
            Directory.Delete(nuevo, true);
        }

        static void Mover(string de, string a)
        {
            if (!File.Exists(de) && !Directory.Exists(de)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(a));
            if (Directory.Exists(de)) Directory.Move(de, a); else File.Move(de, a);
        }

        /// <summary>Vuelve a dejar el código como estaba si algo salió mal.</summary>
        public void Deshacer()
        {
            foreach (var rel in Enumerable.Reverse(hechos))
            {
                var destino = Path.Combine(raiz, rel); var copia = Path.Combine(previo, rel);
                if (!File.Exists(copia) && !Directory.Exists(copia)) { if (!rel.EndsWith(Ajustes.Exe)) Borrar(destino); continue; }
                if (File.Exists(destino) || Directory.Exists(destino))
                {
                    var fuera = Path.Combine(temporal, "descartado_" + Guid.NewGuid().ToString("N"));
                    Mover(destino, fuera);
                    Borrar(fuera);
                }
                Mover(copia, destino);
            }
            hechos.Clear();
        }

        static void Borrar(string r)
        {
            try { if (Directory.Exists(r)) Directory.Delete(r, true); else if (File.Exists(r)) File.Delete(r); }
            catch (Exception) { }
        }

        /// <summary>Se guardan las 2 versiones anteriores del código.</summary>
        public void Limpiar()
        {
            if (!Directory.Exists(temporal)) return;
            foreach (var d in Directory.GetDirectories(temporal, "anterior_*").OrderByDescending(x => x).Skip(2)) Borrar(d);
            foreach (var d in Directory.GetDirectories(temporal, "descartado_*")) Borrar(d);
        }
    }

    /// <summary>Encender y apagar la app (Node.js). Solo apaga el proceso del puerto si de verdad es el Node de esta instalación.</summary>
    class Servidor
    {
        public readonly string Raiz; public int Puerto { get; private set; }
        Process ultimo;
        public Servidor(string raiz, int puerto) { Raiz = raiz; Puerto = puerto; }

        public static int PuertoGuardado(string raiz)
        {
            var f = Path.Combine(raiz, "panel.ini");
            try
            {
                if (File.Exists(f))
                    foreach (var l in File.ReadAllLines(f))
                        if (l.StartsWith("puerto=")) return int.Parse(l.Substring(7).Trim());
            }
            catch (Exception) { }
            return Ajustes.PuertoPorDefecto;
        }

        public void GuardarPuerto() { File.WriteAllText(Path.Combine(Raiz, "panel.ini"), "puerto=" + Puerto + Environment.NewLine, Encoding.ASCII); }

        /// <summary>Si el puerto lo tiene otro programa, pasa al siguiente libre (5181, 5182…) y lo guarda en panel.ini.
        /// Si las otras PC ya entraban por el firewall, abre también el puerto nuevo. Devuelve true si cambió.</summary>
        public bool AsegurarPuerto(Action<string> log)
        {
            var pid = PidDelPuerto();
            if (pid != null ? EsNuestro(pid.Value) : PuertoLibre(Puerto)) return false;
            var viejo = Puerto;
            for (var p = viejo + 1; p <= viejo + 50; p++)
            {
                if (PidDe(p) != null || !PuertoLibre(p)) continue;
                Puerto = p;
                GuardarPuerto();
                log("El puerto " + viejo + " lo está usando otro programa: el Asistente usará el " + p + ". Desde otras PC ahora se entra con " + UrlRed() + ".");
                if (Firewall.Existe(viejo)) Firewall.Abrir(p, log, log);
                return true;
            }
            throw new IOException("Los puertos " + viejo + " a " + (viejo + 50) + " están ocupados por otros programas. Cierra alguno y vuelve a intentar.");
        }

        /// <summary>Prueba a escuchar en el puerto (como lo hará el programa). También detecta puertos reservados por Windows.</summary>
        static bool PuertoLibre(int p)
        {
            var l = new TcpListener(IPAddress.Any, p) { ExclusiveAddressUse = true };
            try { l.Start(); return true; }
            catch (SocketException) { return false; }
            finally { try { l.Stop(); } catch (Exception) { } }
        }

        public string Node { get { return Path.Combine(Raiz, "node", "node.exe"); } }
        public string NpmCli { get { return Path.Combine(Raiz, "node", "node_modules", "npm", "bin", "npm-cli.js"); } }
        public string Url { get { return "http://localhost:" + Puerto; } }
        public string RutaLog { get { return Path.Combine(Raiz, "logs", "servidor.log"); } }
        public bool UsaPostgres { get { var f = Path.Combine(Raiz, ".env"); try { return File.Exists(f) && File.ReadAllLines(f).Any(l => l.TrimStart().StartsWith("DATABASE_URL=")); } catch (Exception) { return false; } } }

        /// <summary>Direcciones para entrar desde otras PC de la red.</summary>
        public string UrlRed()
        {
            try
            {
                // la tarjeta que sale a la red (tiene puerta de enlace) y con dirección de oficina (192.168.x, 10.x, 172.16–31.x),
                // antes que redes virtuales de Windows o una VPN
                var ips = NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                    .Select(n => n.GetIPProperties())
                    .SelectMany(p => p.UnicastAddresses.Select(a => new { ip = a.Address, gw = p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)) }))
                    .Where(x => x.ip.AddressFamily == AddressFamily.InterNetwork && !x.ip.ToString().StartsWith("169.254.")).ToList();
                Func<IPAddress, bool> local = a => { var b = a.GetAddressBytes(); return b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && b[1] >= 16 && b[1] <= 31); };
                var elegida = ips.FirstOrDefault(x => x.gw && local(x.ip)) ?? ips.FirstOrDefault(x => x.gw) ?? ips.FirstOrDefault(x => local(x.ip)) ?? ips.FirstOrDefault();
                var ip = elegida == null ? null : elegida.ip;
                if (ip != null) return "http://" + ip + ":" + Puerto;
            }
            catch (Exception) { }
            return "http://" + Environment.MachineName + ":" + Puerto;
        }

        public int? PidDelPuerto() { return PidDe(Puerto); }

        static int? PidDe(int puerto)
        {
            var o = Procesos.Salida("netstat", "-ano -p TCP", null, 15000, null, null);
            foreach (var l in o.Split('\n'))
            {
                var p = l.Split(new[] { ' ', '\t', '\r' }, StringSplitOptions.RemoveEmptyEntries);
                int pid;
                if (p.Length >= 5 && p[3] == "LISTENING" && p[1].EndsWith(":" + puerto) && int.TryParse(p[4], out pid)) return pid;
            }
            return null;
        }

        bool EsNuestro(int pid) { return string.Equals(RutaDelProceso(pid), Node, StringComparison.OrdinalIgnoreCase); }

        static string RutaDelProceso(int pid)
        {
            using (var s = new System.Management.ManagementObjectSearcher("SELECT ExecutablePath FROM Win32_Process WHERE ProcessId=" + pid))
                foreach (var o in s.Get()) return Convert.ToString(o["ExecutablePath"]);
            return "";
        }

        /// <summary>Encendido = el Node de esta instalación escucha en el puerto (otro programa en el mismo puerto no cuenta).</summary>
        public bool Encendido() { var pid = PidDelPuerto(); return pid != null && EsNuestro(pid.Value); }

        public bool Responde()
        {
            try
            {
                var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Puerto + "/api/sesion");
                r.Timeout = 5000; r.Proxy = null;
                using (var resp = (HttpWebResponse)r.GetResponse()) return resp.StatusCode == HttpStatusCode.OK;
            }
            catch (Exception) { return false; }
        }

        public void Apagar()
        {
            var pid = PidDelPuerto();
            if (pid == null || !EsNuestro(pid.Value)) return;   // el puerto lo tiene otro programa: no se toca
            Procesos.Correr("taskkill", "/PID " + pid.Value + " /T /F", null, null, 15000, null, null);
            for (int i = 0; i < 40 && Encendido(); i++) System.Threading.Thread.Sleep(250);
            if (Encendido()) throw new InvalidOperationException("No se pudo apagar el programa.");
        }

        Dictionary<string, string> Entorno()
        {
            // node\ va primero en el PATH: npm y los procesos hijos usan este Node y no otro de la PC
            return new Dictionary<string, string> { { "PORT", Puerto.ToString() }, { "PATH", Path.Combine(Raiz, "node") + ";" + Environment.GetEnvironmentVariable("PATH") }, { "NODE_ENV", "production" } };
        }

        public void Iniciar(Action<string> log = null)
        {
            if (!File.Exists(Node)) throw new FileNotFoundException("Falta Node.js en " + Node + ". Vuelve a ejecutar el instalador.");
            if (Encendido()) return;
            AsegurarPuerto(log ?? (t => { }));
            Directory.CreateDirectory(Path.GetDirectoryName(RutaLog));
            try { if (File.Exists(RutaLog) && new FileInfo(RutaLog).Length > 5000000) { File.Copy(RutaLog, RutaLog + ".1", true); File.Delete(RutaLog); } } catch (Exception) { }
            File.AppendAllText(RutaLog, Environment.NewLine + "=== Inicio " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===" + Environment.NewLine);
            var orden = "/c \"\"" + Node + "\" --import tsx apps\\server\\src\\index.ts >> \"" + RutaLog + "\" 2>&1\"";
            var si = new ProcessStartInfo("cmd.exe", orden) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Raiz };
            foreach (var kv in Entorno()) si.EnvironmentVariables[kv.Key] = kv.Value;
            ultimo = Process.Start(si);
        }

        /// <summary>Espera a que la app conteste; las migraciones de la base pueden tardar al arrancar.</summary>
        public bool EsperarArriba(int segundos)
        {
            var reloj = Stopwatch.StartNew();
            while (reloj.Elapsed.TotalSeconds < segundos)
            {
                if (Responde()) return true;
                if (ultimo != null && ultimo.HasExited) return Responde();
                System.Threading.Thread.Sleep(500);
            }
            return false;
        }

        public string FinDelLog(int lineas)
        {
            try
            {
                using (var fs = new FileStream(RutaLog, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var r = new StreamReader(fs, Encoding.UTF8))
                {
                    var t = r.ReadToEnd().Split('\n');
                    return string.Join("\n", t.Skip(Math.Max(0, t.Length - lineas)));
                }
            }
            catch (Exception) { return "(sin registro)"; }
        }

        /// <summary>Corre un script del servidor (apps\server\src\...) con el Node de la instalación.</summary>
        public int Script(string nombre, string args, Action<string> log, int ms, IDictionary<string, string> extra)
        {
            var env = Entorno();
            if (extra != null) foreach (var kv in extra) env[kv.Key] = kv.Value;
            return Procesos.Correr(Node, "--import tsx apps\\server\\src\\" + nombre + (string.IsNullOrEmpty(args) ? "" : " " + args), Raiz, log, ms, env, null);
        }

        /// <summary>Con la app apagada: respaldo de la base (PGlite o PostgreSQL).</summary>
        public void CopiaDeBase(string motivo, Action<string> log)
        {
            if (!File.Exists(Path.Combine(Raiz, "node_modules", "tsx", "package.json"))) return;   // instalación nueva: no hay nada que respaldar
            if (!UsaPostgres && !Directory.Exists(Path.Combine(Raiz, "data", "pglite"))) return;
            if (Script("respaldar.ts", motivo, log, 600000, null) != 0) throw new IOException("No se pudo hacer el respaldo de la base. No se cambió nada.");
        }

        /// <summary>Instala las librerías de package-lock.json (necesita internet).</summary>
        public void InstalarRequisitos(Action<string> log)
        {
            var c = Procesos.Correr(Node, "\"" + NpmCli + "\" ci --omit=dev --no-audit --no-fund --loglevel=error", Raiz, log, 1800000, Entorno(), null);
            if (c != 0) throw new IOException("No se pudieron instalar las librerías (npm ci, código " + c + "). ¿Hay internet?");
        }
    }

    /// <summary>Regla del firewall para que las otras PC de la oficina entren (solo red privada o de dominio).</summary>
    static class Firewall
    {
        public static bool Existe(int puerto)
        {
            var regla = string.Format(Ajustes.ReglaFirewall, puerto);
            return Procesos.Salida("netsh", "advfirewall firewall show rule name=\"" + regla + "\"", null, 20000, null, null).Contains(regla);
        }

        /// <summary>Windows pide permiso de administrador una vez. Si no se da, el programa sigue funcionando en esta PC.</summary>
        public static void Abrir(int puerto, Action<string> log, Action<string> avisar)
        {
            var regla = string.Format(Ajustes.ReglaFirewall, puerto);
            if (Existe(puerto)) { log("El puerto " + puerto + " ya estaba abierto para la red."); return; }
            log("Abriendo el puerto " + puerto + " para las otras PC de la oficina. Windows pedirá permiso de administrador…");
            try
            {
                var si = new ProcessStartInfo("netsh", "advfirewall firewall add rule name=\"" + regla + "\" dir=in action=allow protocol=TCP localport=" + puerto + " profile=private,domain") { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
                using (var p = Process.Start(si)) { p.WaitForExit(120000); if (p.ExitCode != 0) throw new IOException("código " + p.ExitCode); }
                log("Puerto " + puerto + " abierto (solo red privada o de dominio).");
            }
            catch (Exception e) { avisar("No se abrió el puerto " + puerto + " en el firewall (" + e.Message + "). En esta PC funciona igual; para entrar desde otras PC vuelve a ejecutar el instalador y acepta el permiso."); }
        }
    }

    /// <summary>La actualización completa. Si la versión nueva no arranca, deja la anterior funcionando.</summary>
    static class Actualizar
    {
        public static string Ejecutar(Servidor sv, byte[] paquete, Action<string> log)
        {
            var zip = Paquete.Comprobar(paquete);
            log("Paquete descargado y comprobado.");
            var nueva = Aplicacion.LeerManifiesto(zip);
            var actual = Aplicacion.LeerVersionLocal(sv.Raiz);
            if (nueva.Version == actual) { log("Ya tienes la última versión (" + actual + ")."); return null; }
            log("Versión nueva: " + nueva.Version + (actual == null ? "" : " (tienes " + actual + ")."));
            var estaba = sv.Encendido();
            log("Apagando el programa…");
            sv.Apagar();
            log("Haciendo un respaldo de la base…");
            try { sv.CopiaDeBase("actualizacion", log); }
            catch (Exception) { if (estaba) { sv.Iniciar(); sv.EsperarArriba(90); } throw; }
            var ap = new Aplicacion(sv.Raiz);
            try
            {
                log("Cambiando los archivos del programa…");
                ap.Aplicar(zip);
                if (ap.RequisitosCambiaron) { log("Instalando librerías nuevas (puede tardar unos minutos)…"); sv.InstalarRequisitos(log); }
                log("Encendiendo la versión nueva…");
                sv.Iniciar(log);
                if (!sv.EsperarArriba(120)) throw new IOException("La versión nueva no arrancó:\n" + sv.FinDelLog(15));
            }
            catch (Exception e)
            {
                log("Falló: " + e.Message);
                log("Volviendo a la versión anterior…");
                try { sv.Apagar(); } catch (Exception) { }
                ap.Deshacer();
                if (ap.RequisitosCambiaron) { try { sv.InstalarRequisitos(log); } catch (Exception) { } }
                sv.Iniciar();
                log(sv.EsperarArriba(120) ? "La versión anterior está funcionando." : "La versión anterior tampoco arrancó. Revisa logs\\servidor.log.");
                throw new IOException("No se actualizó: " + e.Message);
            }
            ap.Limpiar();
            log("Listo: actualizado a " + nueva.Version + ".");
            return nueva.Version;
        }
    }
}
