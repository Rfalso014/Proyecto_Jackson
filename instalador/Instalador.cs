// InstalarAsistente.exe: deja todo listo en una PC y crea el acceso directo al panel.
// Trae el programa dentro (no pide clave ni token). Si el puerto 5180 está ocupado, usa otro libre. Basado en el instalador de Luis.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Asistente
{
    class Opciones
    {
        public string Raiz; public string PaqueteLocal; public int? Puerto;
        public bool Postgres = true; public bool Arranque = true; public bool Firewall = true; public bool Bot;
        public bool SinAccesos; public string DatosDe;
        public Func<string, string, string> PedirOculto;
    }

    static class Instalacion
    {
        const string VersionPython = "3.13.14";
        const string UrlPython = "https://www.python.org/ftp/python/" + VersionPython + "/python-" + VersionPython + "-amd64.exe";
        const string UrlPostgres = "https://get.enterprisedb.com/postgresql/postgresql-18.6-1-windows-x64.exe";
        static string UrlNode { get { return "https://nodejs.org/dist/v" + Ajustes.VersionNode + "/node-v" + Ajustes.VersionNode + "-win-x64.zip"; } }
        public static readonly List<string> Avisos = new List<string>();

        public const string CarpetaPorDefecto = @"C:\Baldera\AsistenteCompras";

        /// <summary>La carpeta donde se instala de verdad. Si se eligió una carpeta personal (Imágenes, Documentos, Escritorio
        /// o cualquier cosa dentro de OneDrive), Windows suele bloquear la escritura ahí («acceso controlado a carpetas») y OneDrive
        /// copiaría la base de datos: se usa la carpeta de siempre. Si se eligió una carpeta con otras cosas, va en una subcarpeta propia.</summary>
        static string CarpetaDeInstalacion(string pedida, Action<string> log)
        {
            string r;
            try { r = string.IsNullOrWhiteSpace(pedida) ? CarpetaPorDefecto : Path.GetFullPath(pedida.Trim()); }
            catch (Exception) { r = CarpetaPorDefecto; }
            r = r.TrimEnd('\\');
            if (r.Length < 3) r = CarpetaPorDefecto;   // «C:» o «C:\» sola
            if (EsCarpetaPersonal(r))
            {
                log("La carpeta " + r + " es personal (OneDrive, Imágenes, Documentos o Escritorio): Windows no deja escribir ahí y OneDrive copiaría la base. Se instala en " + CarpetaPorDefecto + ".");
                r = CarpetaPorDefecto;
            }
            else if (!File.Exists(Path.Combine(r, "version.json")) && Directory.Exists(r) && Directory.EnumerateFileSystemEntries(r).Any()
                && !string.Equals(Path.GetFileName(r), "AsistenteCompras", StringComparison.OrdinalIgnoreCase))
            {
                r = Path.Combine(r, "AsistenteCompras");
                log("Esa carpeta ya tiene otras cosas: se instala en " + r + ".");
            }
            if (PuedeEscribir(r)) return r;
            if (!string.Equals(r, CarpetaPorDefecto, StringComparison.OrdinalIgnoreCase) && PuedeEscribir(CarpetaPorDefecto))
            {
                log("Windows no deja escribir en " + r + ": se instala en " + CarpetaPorDefecto + ".");
                return CarpetaPorDefecto;
            }
            throw new IOException("Windows no deja escribir en " + r + ". Elige otra carpeta con «Cambiar…» (por ejemplo C:\\Baldera\\AsistenteCompras).");
        }

        static bool EsCarpetaPersonal(string r)
        {
            var personales = new List<string>();
            foreach (var f in new[] { Environment.SpecialFolder.MyPictures, Environment.SpecialFolder.MyDocuments, Environment.SpecialFolder.DesktopDirectory,
                Environment.SpecialFolder.MyMusic, Environment.SpecialFolder.MyVideos, Environment.SpecialFolder.Favorites })
                try { personales.Add(Environment.GetFolderPath(f)); } catch (Exception) { }
            foreach (var v in new[] { "OneDrive", "OneDriveCommercial", "OneDriveConsumer" }) personales.Add(Environment.GetEnvironmentVariable(v));
            try { personales.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads")); } catch (Exception) { }
            if (r.IndexOf("\\OneDrive", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            return personales.Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p.TrimEnd('\\'))
                .Any(p => string.Equals(r, p, StringComparison.OrdinalIgnoreCase) || r.StartsWith(p + "\\", StringComparison.OrdinalIgnoreCase));
        }

        static bool PuedeEscribir(string r)
        {
            try
            {
                Directory.CreateDirectory(r);
                var f = Path.Combine(r, ".prueba-escritura");
                File.WriteAllText(f, "ok");
                File.Delete(f);
                return true;
            }
            catch (Exception) { return false; }
        }

        public static void Ejecutar(Opciones o, Action<string> log)
        {
            Avisos.Clear();
            byte[] zip;
            if (o.PaqueteLocal != null) { log("Usando el paquete " + o.PaqueteLocal + "…"); zip = Paquete.DeArchivo(o.PaqueteLocal); }
            else
            {
                zip = Paquete.Incluido();
                if (zip == null) throw new IOException("Este instalador se compiló sin el programa dentro. Vuelve a armarlo con «npm run publicar».");
            }
            Paquete.Comprobar(zip);
            var m = Aplicacion.LeerManifiesto(zip);
            o.Raiz = CarpetaDeInstalacion(o.Raiz, log);
            // el mismo puerto que ya tenía (si se reinstala); si lo tiene otro programa, el siguiente libre
            var sv = new Servidor(o.Raiz, o.Puerto ?? Servidor.PuertoGuardado(o.Raiz));

            if (sv.Encendido()) { log("Apagando el programa que estaba encendido…"); sv.Apagar(); }
            if (!sv.AsegurarPuerto(log)) log("El programa usará el puerto " + sv.Puerto + ".");
            sv.GuardarPuerto();
            var nueva = !File.Exists(Path.Combine(o.Raiz, "version.json"));
            if (!nueva) { log("Ya estaba instalado: se actualiza sin tocar los datos. Haciendo un respaldo…"); try { sv.CopiaDeBase("reinstalacion", log); } catch (Exception e) { Avisar("No se pudo hacer el respaldo previo: " + e.Message, log); } }
            log("Copiando el programa (versión " + m.Version + ")…");
            var ap = new Aplicacion(o.Raiz);
            ap.Aplicar(zip);
            ap.Limpiar();

            PrepararNode(sv, log);
            if (ap.RequisitosCambiaron || !File.Exists(Path.Combine(o.Raiz, "node_modules", "tsx", "package.json")))
            {
                log("Instalando las librerías del programa (unos minutos; necesita internet)…");
                sv.InstalarRequisitos(log);
            }
            else log("Las librerías ya están al día.");

            Directory.CreateDirectory(Path.Combine(o.Raiz, "data"));
            TraerDatos(o, log);
            if (!o.Postgres) log("PostgreSQL omitido: se usa la base interna (data\\pglite).");
            else if (sv.UsaPostgres) log("PostgreSQL ya está configurado (.env).");
            else PrepararPostgres(o, sv, log);

            if (o.Bot) PrepararBot(o.Raiz, log);
            if (!o.SinAccesos) { log("Creando el acceso directo «" + Ajustes.Nombre + "»…"); CrearAccesos(o.Raiz, o.Arranque); }
            if (o.Firewall) Firewall.Abrir(sv.Puerto, log, t => Avisar(t, log));

            log("Encendiendo el programa…");
            sv.Iniciar(log);
            if (!sv.EsperarArriba(180)) throw new IOException("El programa se instaló, pero no arrancó:\n" + sv.FinDelLog(15));
            log("Programa encendido en " + sv.Url + " (desde otras PC: " + sv.UrlRed() + ").");
        }

        static void Avisar(string t, Action<string> log) { Avisos.Add(t); log("AVISO: " + t); }

        // ── Node.js ──────────────────────────────────────────────────────

        static void PrepararNode(Servidor sv, Action<string> log)
        {
            var v = File.Exists(sv.Node) ? Procesos.Salida(sv.Node, "--version", null, 20000, null, null).Trim() : "";
            if (v == "v" + Ajustes.VersionNode) { log("Node.js " + Ajustes.VersionNode + " ya está."); return; }
            var f = Descargar(UrlNode, "Node.js " + Ajustes.VersionNode + " (unos 35 MB)", log);
            var tmp = Path.Combine(Path.GetDirectoryName(f), "extraido");
            try
            {
                log("Descomprimiendo Node.js…");
                ZipFile.ExtractToDirectory(f, tmp);
                var dentro = Directory.GetDirectories(tmp).Single();
                Procesos.ComprobarFirma(Path.Combine(dentro, "node.exe"), "Node.js", "OpenJS Foundation", log);
                var destino = Path.Combine(sv.Raiz, "node");
                if (Directory.Exists(destino)) Directory.Delete(destino, true);
                Directory.Move(dentro, destino);
            }
            finally { try { Directory.Delete(Path.GetDirectoryName(f), true); } catch (Exception) { } }
            log("Node.js " + Ajustes.VersionNode + " listo (solo para este programa; no cambia nada más de la PC).");
        }

        // ── Datos de antes ───────────────────────────────────────────────

        /// <summary>Copia la base interna (PGlite) de otra carpeta, por ejemplo la de la versión de prueba. Solo si aquí no hay datos.</summary>
        static void TraerDatos(Opciones o, Action<string> log)
        {
            if (string.IsNullOrWhiteSpace(o.DatosDe)) return;
            var origen = new[] { o.DatosDe, Path.Combine(o.DatosDe, "pglite"), Path.Combine(o.DatosDe, "data", "pglite") }.FirstOrDefault(d => File.Exists(Path.Combine(d, "PG_VERSION")));
            if (origen == null) { Avisar("En " + o.DatosDe + " no hay datos del Asistente (falta data\\pglite). No se trajo nada.", log); return; }
            var destino = Path.Combine(o.Raiz, "data", "pglite");
            if (Directory.Exists(destino)) { Avisar("Esta instalación ya tiene datos: no se reemplazaron por los de " + o.DatosDe + ".", log); return; }
            log("Copiando los datos de " + origen + "…");
            Copiar(origen, destino);
            var resp = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(origen)), "respaldos");
            if (Directory.Exists(resp) && !Directory.Exists(Path.Combine(o.Raiz, "respaldos"))) { log("Copiando los respaldos…"); Copiar(resp, Path.Combine(o.Raiz, "respaldos")); }
        }

        static void Copiar(string de, string a)
        {
            Directory.CreateDirectory(a);
            foreach (var f in Directory.GetFiles(de)) File.Copy(f, Path.Combine(a, Path.GetFileName(f)));
            foreach (var d in Directory.GetDirectories(de)) Copiar(d, Path.Combine(a, Path.GetFileName(d)));
        }

        // ── PostgreSQL ───────────────────────────────────────────────────

        class ServicioPg { public int Version; public int Puerto; }

        static ServicioPg BuscarPostgres()
        {
            ServicioPg mejor = null;
            using (var svc = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services"))
                foreach (var n in svc.GetSubKeyNames().Where(x => Regex.IsMatch(x, @"^postgresql-x64-\d+$")))
                    using (var k = svc.OpenSubKey(n))
                    {
                        var ver = int.Parse(n.Substring(n.LastIndexOf('-') + 1));
                        var img = Convert.ToString(k.GetValue("ImagePath"));
                        var d = Regex.Match(img, "-D\\s+\"([^\"]+)\"");
                        var puerto = 5432;
                        try
                        {
                            foreach (var l in File.ReadAllLines(Path.Combine(d.Groups[1].Value, "postgresql.conf")))
                            {
                                var p = Regex.Match(l, @"^\s*port\s*=\s*(\d+)");
                                if (p.Success) puerto = int.Parse(p.Groups[1].Value);
                            }
                        }
                        catch (Exception) { }
                        if (mejor == null || ver > mejor.Version) mejor = new ServicioPg { Version = ver, Puerto = puerto };
                    }
            return mejor;
        }

        static string ClaveAlAzar()
        {
            var b = new byte[24];
            using (var r = RandomNumberGenerator.Create()) r.GetBytes(b);
            return "P" + BitConverter.ToString(b).Replace("-", "").ToLowerInvariant();
        }

        static void PrepararPostgres(Opciones o, Servidor sv, Action<string> log)
        {
            string admin = Credenciales.Leer(Ajustes.CredAdminBd);
            var pg = BuscarPostgres();
            if (pg == null)
            {
                try { admin = InstalarPostgres(log); pg = BuscarPostgres(); }
                catch (Exception e) { Avisar("PostgreSQL no se instaló (" + e.Message + "). El programa usará la base interna; puedes volver a ejecutar el instalador.", log); return; }
                if (pg == null) { Avisar("PostgreSQL no quedó instalado. El programa usará la base interna.", log); return; }
            }
            else log("PostgreSQL " + pg.Version + " ya está instalado (puerto " + pg.Puerto + ").");

            var creada = false;
            for (int intento = 0; intento < 3 && !creada; intento++)
            {
                var clave = admin ?? (o.PedirOculto == null ? null : o.PedirOculto("Contraseña de PostgreSQL", "Esta PC ya tiene PostgreSQL. Escribe la contraseña del usuario «postgres» para crear la base del Asistente. Solo se usa ahora: no se guarda."));
                if (string.IsNullOrEmpty(clave)) break;
                var env = new Dictionary<string, string> { { "ASISTENTE_PG_ADMIN", clave } };
                creada = sv.Script("crear-base.ts", "--puerto " + pg.Puerto, log, 300000, env) == 0;
                admin = null;   // si la guardada no sirvió, se pide
            }
            if (!creada) { Avisar("La base PostgreSQL no se configuró. El programa usará la base interna; puedes volver a ejecutar el instalador.", log); return; }
            log("Base de datos PostgreSQL lista.");
            if (Directory.Exists(Path.Combine(o.Raiz, "data", "pglite")))
            {
                log("Pasando los datos de la base interna a PostgreSQL…");
                if (sv.Script("pasar-a-postgres.ts", "", log, 1800000, null) != 0)
                {
                    // sin copia completa no se deja PostgreSQL activo: la app sigue con sus datos de siempre
                    var env = Path.Combine(o.Raiz, ".env");
                    File.WriteAllLines(env, File.ReadAllLines(env).Where(l => !l.TrimStart().StartsWith("DATABASE_URL=")));
                    Avisar("No se pudieron pasar los datos a PostgreSQL: la app sigue con la base interna, sin perder nada.", log);
                }
            }
        }

        static string InstalarPostgres(Action<string> log)
        {
            var f = Descargar(UrlPostgres, "PostgreSQL 18 (unos 370 MB)", log);
            Procesos.ComprobarFirma(f, "PostgreSQL", "EnterpriseDB", log);
            var clave = ClaveAlAzar();
            // Primero en Windows: si algo falla después, la contraseña no se pierde. Va en un archivo temporal, no en la línea de órdenes.
            Credenciales.Guardar(Ajustes.CredAdminBd, clave);
            var opciones = Path.Combine(Path.GetDirectoryName(f), "opciones_" + Guid.NewGuid().ToString("N") + ".txt");
            File.WriteAllText(opciones, "superpassword=" + clave + Environment.NewLine, Encoding.ASCII);
            try
            {
                log("Instalando PostgreSQL. Windows pedirá permiso de administrador…");
                var si = new ProcessStartInfo(f, "--mode unattended --unattendedmodeui none --optionfile \"" + opciones + "\"") { UseShellExecute = true, Verb = "runas" };
                using (var p = Process.Start(si))
                {
                    if (!p.WaitForExit(1800000)) throw new IOException("tardó demasiado");
                    if (p.ExitCode != 0) throw new IOException("código " + p.ExitCode);
                }
            }
            finally
            {
                try { File.Delete(opciones); } catch (Exception) { }
                try { Directory.Delete(Path.GetDirectoryName(f), true); } catch (Exception) { }
            }
            log("PostgreSQL instalado.");
            return clave;
        }

        // ── Bot del ERP y lector de fotos (Python) ───────────────────────

        static string Probar(string exe, string args)
        {
            var o = Procesos.Salida(exe, args + " -c \"import sys;print(sys.version_info[:2]==(3,13),sys.executable)\"", null, 20000, null, null);
            return o.StartsWith("True ") ? o.Substring(5).Trim() : null;
        }

        static void PrepararBot(string raiz, Action<string> log)
        {
            try
            {
                var venv = Path.Combine(raiz, "bot", ".venv", "Scripts", "python.exe");
                if (!File.Exists(venv))
                {
                    var propio = Path.Combine(raiz, "python", "python.exe");
                    var py = (File.Exists(propio) ? Probar(propio, "") : null) ?? Probar("py", "-3.13");
                    if (py == null)
                    {
                        var f = Descargar(UrlPython, "Python " + VersionPython, log);
                        Procesos.ComprobarFirma(f, "Python", "Python Software Foundation", log);
                        log("Instalando Python (solo para este programa)…");
                        var c = Procesos.Correr(f, "/quiet InstallAllUsers=0 TargetDir=\"" + Path.Combine(raiz, "python") + "\" Include_launcher=0 Include_test=0 Include_doc=0 Include_tcltk=0 Shortcuts=0 PrependPath=0 AssociateFiles=0", null, null, 900000, null, null);
                        try { Directory.Delete(Path.GetDirectoryName(f), true); } catch (Exception) { }
                        if (c != 0 || !File.Exists(propio)) throw new IOException("no se pudo instalar Python (código " + c + ")");
                        py = propio;
                    }
                    log("Creando el entorno de Python del bot…");
                    if (Procesos.Correr(py, "-m venv \"" + Path.Combine(raiz, "bot", ".venv") + "\"", raiz, log, 300000, null, null) != 0) throw new IOException("no se pudo crear el entorno");
                }
                log("Instalando las librerías del bot y del lector de fotos…");
                if (Procesos.Correr(venv, "-m pip install --disable-pip-version-check -q -r requirements.txt", Path.Combine(raiz, "bot"), log, 1800000, null, null) != 0) throw new IOException("pip falló");
                log("Bot del ERP y lector de fotos listos.");
            }
            catch (Exception e) { Avisar("El bot del ERP y el lector de fotos no quedaron listos (" + e.Message + "). El resto funciona; puedes volver a ejecutar el instalador.", log); }
        }

        // ── Descargas ────────────────────────────────────────────────────

        /// <summary>Baja a una carpeta temporal propia. Quien llama comprueba la firma antes de usarlo.</summary>
        static string Descargar(string url, string nombre, Action<string> log)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var dir = Path.Combine(Path.GetTempPath(), "asistente_instalacion_" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            var destino = Path.Combine(dir, Path.GetFileName(new Uri(url).LocalPath));
            log("Descargando " + nombre + "…");
            var r = (HttpWebRequest)WebRequest.Create(url);
            r.UserAgent = "AsistenteCompras-Instalador"; r.Timeout = 60000; r.ReadWriteTimeout = 120000;
            using (var resp = r.GetResponse())
            using (var s = resp.GetResponseStream())
            using (var d = File.Create(destino))
            {
                var b = new byte[1 << 18]; long total = resp.ContentLength, hechos = 0; int leidos, marca = 0;
                while ((leidos = s.Read(b, 0, b.Length)) > 0)
                {
                    d.Write(b, 0, leidos); hechos += leidos;
                    if (total > 0 && (int)(hechos * 100 / total) / 20 > marca) { marca = (int)(hechos * 100 / total) / 20; log("  " + marca * 20 + " %"); }
                }
            }
            return destino;
        }

        // ── Accesos directos, arranque y firewall ────────────────────────

        static void Acceso(string archivo, string exe, string raiz, string args, string descripcion)
        {
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic a = shell.CreateShortcut(archivo);
            a.TargetPath = exe; a.Arguments = args; a.WorkingDirectory = raiz; a.IconLocation = exe + ",0"; a.Description = descripcion;
            a.Save();
        }

        static void CrearAccesos(string raiz, bool arranque)
        {
            var exe = Path.Combine(raiz, Ajustes.Exe);
            foreach (var carpeta in new[] { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.Programs) })
                Acceso(Path.Combine(carpeta, Ajustes.Nombre + ".lnk"), exe, raiz, "", "Panel del Asistente de Compras: iniciar, apagar, abrir, respaldar y actualizar");
            // Al iniciar sesión en Windows, el programa se enciende solo (sin ventana). Así el panel lo puede apagar sin permiso de administrador.
            var inicio = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), Ajustes.Nombre + " (encender).lnk");
            if (arranque) Acceso(inicio, exe, raiz, "--iniciar", "Enciende el Asistente de Compras al iniciar sesión");
            else if (File.Exists(inicio)) File.Delete(inicio);
        }
    }

    class VentanaInstalador : Form
    {
        readonly TextBox carpeta = new TextBox { Dock = DockStyle.Fill };
        readonly TextBox datos = new TextBox { Dock = DockStyle.Fill };
        readonly CheckBox postgres = Casilla("Guardar los datos en PostgreSQL (recomendado). Si la PC no lo tiene, lo instala.", true);
        readonly CheckBox arranque = Casilla("Encender el programa solo al iniciar sesión en Windows", true);
        readonly CheckBox firewall = Casilla("Permitir que las otras PC de la oficina entren (abre el puerto del programa en el firewall)", true);
        readonly CheckBox bot = Casilla("Bot del ERP y lector de fotos de precios (instala Python, unos 100 MB más)", false);
        readonly TextBox registro = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, BorderStyle = BorderStyle.None, BackColor = Tema.Tarjeta, ForeColor = Tema.Apagado, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 9f) };
        readonly Boton instalar = new Boton("Instalar", true);
        readonly Button elegir = Chico("Cambiar…"), elegirDatos = Chico("Elegir…");

        static CheckBox Casilla(string t, bool v) { return new CheckBox { Text = t, Checked = v, Dock = DockStyle.Fill, ForeColor = Tema.Texto, AutoSize = false }; }
        static Button Chico(string t) { return new Button { Text = t, FlatStyle = FlatStyle.Flat, ForeColor = Tema.Texto, Dock = DockStyle.Fill }; }

        public VentanaInstalador(string raizInicial)
        {
            Text = "Instalar " + Ajustes.Nombre; ClientSize = new Size(640, 640); MinimumSize = new Size(580, 600);
            StartPosition = FormStartPosition.CenterScreen; BackColor = Tema.Fondo; ForeColor = Tema.Texto; Font = new Font("Segoe UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
            carpeta.Text = raizInicial;

            var t = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 3, RowCount = 10 };
            t.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 140)); t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); t.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 90));
            foreach (var h in new[] { 58, 34, 34, 18, 26, 26, 26, 26, 54 }) t.RowStyles.Add(new RowStyle(SizeType.Absolute, h));
            t.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            var intro = new Label { Text = "Instala el programa (viene dentro de este archivo) y todo lo que necesita: Node.js, sus librerías y PostgreSQL si hacen falta. No pide clave. Si ya estaba instalado, lo actualiza sin tocar los datos.", Dock = DockStyle.Fill, ForeColor = Tema.Apagado };
            t.Controls.Add(intro, 0, 0); t.SetColumnSpan(intro, 3);
            Fila(t, 1, "Carpeta", carpeta, elegir);
            Fila(t, 2, "Traer datos de", datos, elegirDatos);
            var ayuda = new Label { Text = "Opcional: la carpeta de la versión anterior (con data\\pglite), para no empezar de cero.", Dock = DockStyle.Fill, ForeColor = Tema.Apagado, Font = new Font("Segoe UI", 8.5f) };
            t.Controls.Add(ayuda, 1, 3); t.SetColumnSpan(ayuda, 2);
            var fila = 4;
            foreach (var c in new[] { postgres, arranque, firewall, bot }) { t.Controls.Add(c, 0, fila); t.SetColumnSpan(c, 3); fila++; }
            t.Controls.Add(instalar, 0, 8); t.SetColumnSpan(instalar, 3);
            var marco = new Panel { Dock = DockStyle.Fill, BackColor = Tema.Tarjeta, Padding = new Padding(10, 8, 10, 8) };
            marco.Controls.Add(registro);
            t.Controls.Add(marco, 0, 9); t.SetColumnSpan(marco, 3);
            Controls.Add(t); Controls.Add(new Encabezado());

            elegir.Click += (s, e) => { using (var d = new FolderBrowserDialog { SelectedPath = carpeta.Text }) if (d.ShowDialog(this) == DialogResult.OK) carpeta.Text = d.SelectedPath; };
            elegirDatos.Click += (s, e) => { using (var d = new FolderBrowserDialog { Description = "Carpeta de la versión de prueba (app) o su carpeta data" }) if (d.ShowDialog(this) == DialogResult.OK) datos.Text = d.SelectedPath; };
            instalar.Click += (s, e) => Empezar();
            var v = Paquete.Incluido();
            Log(v == null ? "Este instalador no trae el programa dentro: ármalo con «npm run publicar»." : "Trae la versión " + Aplicacion.LeerManifiesto(v).Version + ".");
        }

        static void Fila(TableLayoutPanel t, int f, string etiqueta, Control campo, Control boton)
        {
            t.Controls.Add(new Label { Text = etiqueta, TextAlign = ContentAlignment.MiddleLeft, Dock = DockStyle.Fill }, 0, f);
            t.Controls.Add(campo, 1, f); t.Controls.Add(boton, 2, f);
        }

        void Log(string t)
        {
            if (InvokeRequired) { BeginInvoke((Action<string>)Log, t); return; }
            registro.AppendText((registro.TextLength > 0 ? "\r\n" : "") + DateTime.Now.ToString("HH:mm:ss") + "  " + t.Replace("\n", "\r\n"));
        }

        void Habilitar(bool si)
        {
            foreach (var c in new Control[] { instalar, carpeta, datos, elegir, elegirDatos, postgres, arranque, firewall, bot }) c.Enabled = si;
        }

        void Empezar()
        {
            var o = new Opciones
            {
                Raiz = carpeta.Text.Trim(), DatosDe = datos.Text.Trim(),
                Postgres = postgres.Checked, Arranque = arranque.Checked, Firewall = firewall.Checked, Bot = bot.Checked,
            };
            o.PedirOculto = (titulo, texto) => (string)Invoke((Func<string>)(() => Dialogo.Pedir(this, titulo, texto, true)));
            Habilitar(false);
            new Thread(() =>
            {
                try
                {
                    Instalacion.Ejecutar(o, Log);
                    Log(Instalacion.Avisos.Count == 0 ? "\nInstalación terminada. Abre «" + Ajustes.Nombre + "» desde el escritorio." : "\nInstalación terminada con avisos (arriba).");
                    BeginInvoke((Action)(() =>
                    {
                        instalar.Text = "Abrir el panel"; instalar.Enabled = true;
                        instalar.Click += (s, e) => { Process.Start(new ProcessStartInfo(Path.Combine(o.Raiz, Ajustes.Exe)) { UseShellExecute = true, WorkingDirectory = o.Raiz }).Dispose(); Close(); };
                    }));
                }
                catch (Exception e)
                {
                    Log("\nNo se pudo terminar: " + e.Message);
                    BeginInvoke((Action)(() => Habilitar(true)));
                }
            }) { IsBackground = true }.Start();
        }
    }

    static class ProgramaInstalador
    {
        [STAThread]
        static int Main(string[] a)
        {
            var defecto = Instalacion.CarpetaPorDefecto;
            if (a.Contains("--auto"))
            {
                // Sin ventanas: para instalar en esta misma PC y para las pruebas. Usa el programa que trae dentro;
                // --paquete usa otro (.pkg o un InstalarAsistente.exe). --puerto fija el puerto (si está ocupado, usa el siguiente libre).
                var salida = ProgramaPanel.Argumento(a, "--log");
                Action<string> log = t => { if (salida != null) lock (a) File.AppendAllText(salida, DateTime.Now.ToString("HH:mm:ss") + "  " + t + Environment.NewLine, Encoding.UTF8); };
                try
                {
                    var o = new Opciones
                    {
                        Raiz = Path.GetFullPath(ProgramaPanel.Argumento(a, "--carpeta") ?? defecto),
                        PaqueteLocal = ProgramaPanel.Argumento(a, "--paquete"),
                        Postgres = !a.Contains("--sin-postgres"), SinAccesos = a.Contains("--sin-accesos"), Arranque = !a.Contains("--sin-arranque"),
                        Firewall = !a.Contains("--sin-firewall"), Bot = a.Contains("--con-bot"), DatosDe = ProgramaPanel.Argumento(a, "--datos-de"),
                    };
                    if (ProgramaPanel.Argumento(a, "--puerto") != null) o.Puerto = int.Parse(ProgramaPanel.Argumento(a, "--puerto"));
                    Instalacion.Ejecutar(o, log);
                    log("LISTO");
                    return 0;
                }
                catch (Exception e) { log("ERROR: " + e.Message); return 1; }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (a.Contains("--captura"))
            {
                using (var v = new VentanaInstalador(defecto))
                {
                    v.ShowInTaskbar = false; v.StartPosition = FormStartPosition.Manual; v.Location = new Point(-3000, -3000);
                    v.Show();
                    Application.DoEvents();
                    using (var b = new Bitmap(v.Width, v.Height)) { v.DrawToBitmap(b, new Rectangle(0, 0, v.Width, v.Height)); b.Save(ProgramaPanel.Argumento(a, "--captura")); }
                }
                return 0;
            }
            Application.Run(new VentanaInstalador(defecto));
            return 0;
        }
    }
}
