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
        public const string CredClave = "AsistenteCompras/PaqueteClave";
        public const string CredToken = "AsistenteCompras/GitHubToken";
        public const string CredAdminBd = "AsistenteCompras/PostgresAdmin";
        public const int PuertoPorDefecto = 5180;
        public const string VersionNode = "24.19.0";
        public const string Exe = "AsistentePanel.exe";
    }

    /// <summary>AES-256-CBC + HMAC-SHA256 (cifrar y luego firmar). Sin la clave no se lee ni se puede falsificar.</summary>
    static class Paquete
    {
        static readonly byte[] Magia = Encoding.ASCII.GetBytes("ASC1");
        const string Prefijo = "asc1_";

        static byte[] Derivar(byte[] clave, string uso)
        {
            using (var h = new HMACSHA256(clave)) return h.ComputeHash(Encoding.ASCII.GetBytes(uso));
        }

        public static byte[] ClaveNueva()
        {
            var k = new byte[32];
            using (var r = RandomNumberGenerator.Create()) r.GetBytes(k);
            return k;
        }

        public static string ClaveATexto(byte[] k) { return Prefijo + Convert.ToBase64String(k); }

        /// <summary>Acepta la clave como venga: el texto pegado (con o sin «asc1_», con comillas, espacios, saltos de línea
        /// o una etiqueta delante) o la ruta de un archivo .txt que la tenga. Devuelve la clave limpia («asc1_…»).</summary>
        public static string NormalizarClave(string t)
        {
            t = (t ?? "").Replace("﻿", "").Replace("​", "").Trim().Trim('"', '\'', '“', '”', '«', '»').Trim();
            if (t.Length > 0 && t.Length < 260 && t.IndexOfAny(Path.GetInvalidPathChars()) < 0)
                try { if (File.Exists(t)) t = File.ReadAllText(t).Replace("﻿", ""); } catch (Exception) { }
            if (System.Text.RegularExpressions.Regex.IsMatch(t, @"(github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}"))
                throw new InvalidDataException("Eso es una clave (token) de GitHub, no la clave de instalación. Aquí va la clave de instalación: "
                    + "el archivo Asistente_clave_instalacion.txt (en Documentos de la PC donde se prepara el programa; su texto empieza por " + Prefijo + "). "
                    + "El token de GitHub no hace falta para instalar; el panel lo pide la primera vez que pulses «Actualizar».");
            var junto = System.Text.RegularExpressions.Regex.Replace(t, @"\s+", "");
            var m = System.Text.RegularExpressions.Regex.Match(junto, @"asc1_([A-Za-z0-9+/]{43}=)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!m.Success) m = System.Text.RegularExpressions.Regex.Match(t, @"(?<![A-Za-z0-9+/_])([A-Za-z0-9+/]{43}=)(?![A-Za-z0-9+/=])");
            if (!m.Success) throw new InvalidDataException(t.Length == 0
                ? "Falta la clave: pégala o elige el archivo .txt con «Archivo…»."
                : "Eso no parece la clave de instalación. Pega el texto que empieza por " + Prefijo + " o elige el archivo .txt de la clave con «Archivo…».");
            return Prefijo + m.Groups[1].Value;
        }

        public static byte[] ClaveDeTexto(string t)
        {
            t = NormalizarClave(t);
            byte[] k;
            try { k = Convert.FromBase64String(t.Substring(Prefijo.Length)); }
            catch (FormatException) { throw new InvalidDataException("La clave no tiene el formato correcto."); }
            if (k.Length != 32) throw new InvalidDataException("La clave no tiene el largo correcto.");
            return k;
        }

        public static byte[] Cifrar(byte[] datos, byte[] clave)
        {
            using (var aes = Aes.Create())
            {
                aes.KeySize = 256; aes.Mode = CipherMode.CBC; aes.Padding = PaddingMode.PKCS7;
                aes.Key = Derivar(clave, "cifrar"); aes.GenerateIV();
                byte[] cifrado;
                using (var enc = aes.CreateEncryptor()) cifrado = enc.TransformFinalBlock(datos, 0, datos.Length);
                using (var ms = new MemoryStream())
                {
                    ms.Write(Magia, 0, 4); ms.Write(aes.IV, 0, 16); ms.Write(cifrado, 0, cifrado.Length);
                    byte[] firma;
                    using (var h = new HMACSHA256(Derivar(clave, "firmar"))) firma = h.ComputeHash(ms.ToArray());
                    ms.Write(firma, 0, 32);
                    return ms.ToArray();
                }
            }
        }

        public static byte[] Descifrar(byte[] p, byte[] clave)
        {
            if (p.Length < 4 + 16 + 16 + 32 || !p.Take(4).SequenceEqual(Magia)) throw new InvalidDataException("El archivo no es un paquete del Asistente de Compras.");
            byte[] firma;
            using (var h = new HMACSHA256(Derivar(clave, "firmar"))) firma = h.ComputeHash(p, 0, p.Length - 32);
            int dif = 0;
            for (int i = 0; i < 32; i++) dif |= firma[i] ^ p[p.Length - 32 + i];
            if (dif != 0) throw new InvalidDataException("La clave no es correcta o el paquete fue alterado. No se aplicó nada.");
            using (var aes = Aes.Create())
            {
                aes.KeySize = 256; aes.Mode = CipherMode.CBC; aes.Padding = PaddingMode.PKCS7;
                aes.Key = Derivar(clave, "cifrar");
                var iv = new byte[16]; Array.Copy(p, 4, iv, 0, 16); aes.IV = iv;
                using (var dec = aes.CreateDecryptor()) return dec.TransformFinalBlock(p, 20, p.Length - 20 - 32);
            }
        }
    }

    /// <summary>Administrador de credenciales de Windows: la clave del paquete y el permiso de GitHub no van a ningún archivo.</summary>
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

        /// <summary>`pedirToken` se llama solo si no hay ninguna credencial que sirva (el repositorio es privado).</summary>
        public static byte[] BajarPaquete(Func<string> pedirToken)
        {
            var candidatos = new List<Func<string>> { () => Credenciales.Leer(Ajustes.CredToken), TokenDeGit, () => null };
            foreach (var c in candidatos)
            {
                var t = c();
                if (t == null && c != candidatos[2]) continue;
                try { return Bajar(t); }
                catch (WebException e) { if (!SinPermiso(e)) throw new IOException("No se pudo conectar con GitHub: " + e.Message); }
            }
            var nuevo = pedirToken == null ? null : pedirToken();
            if (string.IsNullOrWhiteSpace(nuevo)) throw new IOException("GitHub no da acceso al repositorio: hace falta una clave de acceso (token) de solo lectura.");
            try
            {
                var d = Bajar(nuevo.Trim());
                Credenciales.Guardar(Ajustes.CredToken, nuevo.Trim());
                return d;
            }
            catch (WebException e) { throw new IOException("GitHub rechazó esa clave de acceso: " + e.Message); }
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
        public readonly string Raiz; public readonly int Puerto;
        Process ultimo;
        public Servidor(string raiz, int puerto) { Raiz = raiz; Puerto = puerto; }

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

        public int? PidDelPuerto()
        {
            var o = Procesos.Salida("netstat", "-ano -p TCP", null, 15000, null, null);
            foreach (var l in o.Split('\n'))
            {
                var p = l.Split(new[] { ' ', '\t', '\r' }, StringSplitOptions.RemoveEmptyEntries);
                int pid;
                if (p.Length >= 5 && p[3] == "LISTENING" && p[1].EndsWith(":" + Puerto) && int.TryParse(p[4], out pid)) return pid;
            }
            return null;
        }

        static string RutaDelProceso(int pid)
        {
            using (var s = new System.Management.ManagementObjectSearcher("SELECT ExecutablePath FROM Win32_Process WHERE ProcessId=" + pid))
                foreach (var o in s.Get()) return Convert.ToString(o["ExecutablePath"]);
            return "";
        }

        public bool Encendido() { return PidDelPuerto() != null; }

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
            if (pid == null) return;
            if (!string.Equals(RutaDelProceso(pid.Value), Node, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("El puerto " + Puerto + " lo está usando otro programa. No se apagó.");
            Procesos.Correr("taskkill", "/PID " + pid.Value + " /T /F", null, null, 15000, null, null);
            for (int i = 0; i < 40 && Encendido(); i++) System.Threading.Thread.Sleep(250);
            if (Encendido()) throw new InvalidOperationException("No se pudo apagar el programa.");
        }

        Dictionary<string, string> Entorno()
        {
            // node\ va primero en el PATH: npm y los procesos hijos usan este Node y no otro de la PC
            return new Dictionary<string, string> { { "PORT", Puerto.ToString() }, { "PATH", Path.Combine(Raiz, "node") + ";" + Environment.GetEnvironmentVariable("PATH") }, { "NODE_ENV", "production" } };
        }

        public void Iniciar()
        {
            if (!File.Exists(Node)) throw new FileNotFoundException("Falta Node.js en " + Node + ". Vuelve a ejecutar el instalador.");
            if (Encendido()) return;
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

    /// <summary>La actualización completa. Si la versión nueva no arranca, deja la anterior funcionando.</summary>
    static class Actualizar
    {
        public static string Ejecutar(Servidor sv, byte[] paquete, byte[] clave, Action<string> log)
        {
            var zip = Paquete.Descifrar(paquete, clave);
            log("Paquete verificado: la firma coincide.");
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
                sv.Iniciar();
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
