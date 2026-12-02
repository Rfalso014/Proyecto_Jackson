// El panel del acceso directo: Iniciar, Abrir la página, Reiniciar, Apagar, Respaldar ahora y Actualizar.
// Mismo aspecto que el panel del proyecto de Luis.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace Asistente
{
    static class Tema
    {
        public static readonly Color Fondo = Color.FromArgb(13, 13, 16);
        public static readonly Color Tarjeta = Color.FromArgb(22, 24, 31);
        public static readonly Color Borde = Color.FromArgb(44, 47, 58);
        public static readonly Color Texto = Color.FromArgb(236, 237, 240);
        public static readonly Color Apagado = Color.FromArgb(150, 153, 165);
        public static readonly Color Rojo = Color.FromArgb(225, 29, 58);
        public static readonly Color RojoOscuro = Color.FromArgb(170, 20, 44);
        public static readonly Color Verde = Color.FromArgb(52, 211, 153);
    }

    static class Dialogo
    {
        /// <summary>Pide un dato. Con `oculto`, no se ve al escribirlo.</summary>
        public static string Pedir(IWin32Window padre, string titulo, string explicacion, bool oculto)
        {
            using (var f = new Form { Text = titulo, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent, MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(460, 170), BackColor = Tema.Tarjeta, ForeColor = Tema.Texto, Font = new Font("Segoe UI", 9.5f), ShowInTaskbar = false })
            {
                var e = new Label { Text = explicacion, Left = 16, Top = 14, Width = 428, Height = 76 };
                var t = new TextBox { Left = 16, Top = 94, Width = 428, UseSystemPasswordChar = oculto };
                var ok = new Button { Text = "Aceptar", DialogResult = DialogResult.OK, Left = 268, Top = 128, Width = 84, FlatStyle = FlatStyle.System };
                var no = new Button { Text = "Cancelar", DialogResult = DialogResult.Cancel, Left = 360, Top = 128, Width = 84, FlatStyle = FlatStyle.System };
                f.Controls.AddRange(new Control[] { e, t, ok, no });
                f.AcceptButton = ok; f.CancelButton = no;
                return f.ShowDialog(padre) == DialogResult.OK ? t.Text.Trim() : null;
            }
        }
    }

    class Boton : Button
    {
        public bool Principal;
        public Boton(string texto, bool principal)
        {
            Text = texto; Principal = principal;
            FlatStyle = FlatStyle.Flat; Dock = DockStyle.Fill; Margin = new Padding(6);
            Font = new Font("Segoe UI Semibold", 10.5f); ForeColor = Color.White; Cursor = Cursors.Hand;
            BackColor = principal ? Tema.Rojo : Tema.Tarjeta;
            FlatAppearance.BorderColor = principal ? Tema.RojoOscuro : Tema.Borde;
            FlatAppearance.BorderSize = 1;
            FlatAppearance.MouseOverBackColor = principal ? Color.FromArgb(240, 48, 76) : Color.FromArgb(34, 37, 47);
            FlatAppearance.MouseDownBackColor = principal ? Tema.RojoOscuro : Color.FromArgb(28, 30, 38);
            UseVisualStyleBackColor = false; TabStop = true;
        }
        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            BackColor = !Enabled ? Color.FromArgb(28, 29, 35) : Principal ? Tema.Rojo : Tema.Tarjeta;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (Enabled) return;
            // Windows dibuja casi invisible el texto de un botón plano desactivado.
            e.Graphics.Clear(BackColor);
            using (var p = new Pen(Tema.Borde)) e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Color.FromArgb(125, 128, 140), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
    }

    class Encabezado : Panel
    {
        public Encabezado() { DoubleBuffered = true; Height = 74; Dock = DockStyle.Top; }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            using (var b = new LinearGradientBrush(ClientRectangle, Tema.Rojo, Tema.RojoOscuro, 0f)) g.FillRectangle(b, ClientRectangle);
            using (var c = new GraphicsPath())
            {
                var r = new Rectangle(18, 17, 40, 40); const int d = 12;
                c.AddArc(r.X, r.Y, d, d, 180, 90); c.AddArc(r.Right - d, r.Y, d, d, 270, 90); c.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); c.AddArc(r.X, r.Bottom - d, d, d, 90, 90); c.CloseFigure();
                g.FillPath(Brushes.White, c);
                using (var f = new Font("Segoe UI", 19f, FontStyle.Bold))
                using (var br = new SolidBrush(Tema.Rojo))
                using (var s = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center }) g.DrawString("B", f, br, r, s);
            }
            using (var f = new Font("Segoe UI Semibold", 14f)) g.DrawString("Baldera Comunicaciones", f, Brushes.White, 68, 13);
            using (var f = new Font("Segoe UI", 9.5f))
            using (var br = new SolidBrush(Color.FromArgb(255, 220, 226))) g.DrawString("Asistente de Compras y Traslados", f, br, 69, 40);
        }
    }

    class VentanaPanel : Form
    {
        readonly Servidor sv;
        readonly Boton iniciar = new Boton("Iniciar programa", true);
        readonly Boton apagar = new Boton("Apagar", false);
        readonly Boton reiniciar = new Boton("Reiniciar", false);
        readonly Boton abrir = new Boton("Abrir la página", false);
        readonly Boton respaldar = new Boton("Respaldar ahora", false);
        readonly Boton actualizar = new Boton("Actualizar", false);
        readonly Label punto = new Label { AutoSize = false, Width = 12, Height = 12, Margin = new Padding(0, 6, 8, 0) };
        readonly Label estado = new Label { AutoSize = true, Font = new Font("Segoe UI Semibold", 11f), ForeColor = Tema.Texto, Margin = new Padding(0, 1, 0, 0) };
        readonly Label direccion = new Label { AutoSize = false, Dock = DockStyle.Fill, ForeColor = Tema.Apagado, Padding = new Padding(26, 0, 0, 0) };
        readonly Label version = new Label { AutoSize = true, ForeColor = Tema.Apagado, Dock = DockStyle.Right, Padding = new Padding(0, 5, 0, 0) };
        readonly TextBox registro = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, BorderStyle = BorderStyle.None, BackColor = Tema.Tarjeta, ForeColor = Tema.Apagado, Dock = DockStyle.Fill, Font = new Font("Segoe UI", 9f), TabStop = false };
        readonly System.Windows.Forms.Timer reloj = new System.Windows.Forms.Timer { Interval = 2500 };
        volatile bool ocupado;
        volatile bool consultando;

        public VentanaPanel(Servidor sv)
        {
            this.sv = sv;
            Text = Ajustes.Nombre; ClientSize = new Size(540, 500); MinimumSize = new Size(500, 480);
            StartPosition = FormStartPosition.CenterScreen; BackColor = Tema.Fondo; ForeColor = Tema.Texto;
            Font = new Font("Segoe UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            var cuerpo = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(14), ColumnCount = 1, RowCount = 4, BackColor = Tema.Fondo };
            cuerpo.RowStyles.Add(new RowStyle(SizeType.Absolute, 34));
            cuerpo.RowStyles.Add(new RowStyle(SizeType.Absolute, 24));
            cuerpo.RowStyles.Add(new RowStyle(SizeType.Absolute, 186));
            cuerpo.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

            var barra = new Panel { Dock = DockStyle.Fill, Padding = new Padding(6, 4, 6, 0) };
            var izquierda = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Dock = DockStyle.Left, WrapContents = false };
            izquierda.Controls.Add(punto); izquierda.Controls.Add(estado);
            barra.Controls.Add(version); barra.Controls.Add(izquierda);

            var rejilla = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 3 };
            rejilla.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50)); rejilla.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
            for (int i = 0; i < 3; i++) rejilla.RowStyles.Add(new RowStyle(SizeType.Percent, 33.33f));
            rejilla.Controls.Add(iniciar, 0, 0); rejilla.Controls.Add(abrir, 1, 0);
            rejilla.Controls.Add(reiniciar, 0, 1); rejilla.Controls.Add(apagar, 1, 1);
            rejilla.Controls.Add(respaldar, 0, 2); rejilla.Controls.Add(actualizar, 1, 2);

            var marco = new Panel { Dock = DockStyle.Fill, BackColor = Tema.Tarjeta, Padding = new Padding(10, 8, 10, 8), Margin = new Padding(6) };
            marco.Controls.Add(registro);

            cuerpo.Controls.Add(barra, 0, 0); cuerpo.Controls.Add(direccion, 0, 1); cuerpo.Controls.Add(rejilla, 0, 2); cuerpo.Controls.Add(marco, 0, 3);
            Controls.Add(cuerpo); Controls.Add(new Encabezado());

            iniciar.Click += (s, e) => Tarea("Encendiendo…", () => { sv.Iniciar(); Comprobar(); });
            apagar.Click += (s, e) => Tarea("Apagando…", () => { sv.Apagar(); Log("Programa apagado."); });
            reiniciar.Click += (s, e) => Tarea("Reiniciando…", () => { sv.Apagar(); sv.Iniciar(); Comprobar(); });
            abrir.Click += (s, e) => AbrirPagina();
            respaldar.Click += (s, e) => Tarea("Respaldando…", Respaldar);
            actualizar.Click += (s, e) => Tarea("Buscando actualización…", HacerActualizacion);
            reloj.Tick += (s, e) => Refrescar();
            reloj.Start();
            version.Text = Etiqueta();
            Log("Listo. Base de datos: " + (sv.UsaPostgres ? "PostgreSQL" : "interna (PGlite)") + ".");
            Refrescar();
        }

        string Etiqueta()
        {
            var v = Aplicacion.LeerVersionLocal(sv.Raiz);
            return v == null ? "" : "Versión " + v;
        }

        void Comprobar()
        {
            if (!sv.EsperarArriba(120)) throw new IOException("El programa no arrancó. Últimas líneas del registro:\r\n" + sv.FinDelLog(12));
            Log("Programa encendido en " + sv.Url + ".");
        }

        void AbrirPagina()
        {
            if (!sv.Encendido()) { Log("El programa está apagado. Pulsa «Iniciar programa»."); return; }
            Process.Start(new ProcessStartInfo(sv.Url) { UseShellExecute = true }).Dispose();
        }

        /// <summary>Encendido: lo hace la app (como Ajustes → Respaldos). Apagado: con el script de respaldo.</summary>
        void Respaldar()
        {
            if (!sv.Encendido()) { sv.CopiaDeBase("manual", Log); return; }
            try
            {
                var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + sv.Puerto + "/api/respaldos");
                r.Method = "POST"; r.ContentType = "application/json"; r.Headers["x-asistente"] = "1"; r.Timeout = 600000; r.Proxy = null;
                var cuerpo = Encoding.UTF8.GetBytes("{}");
                using (var s = r.GetRequestStream()) s.Write(cuerpo, 0, cuerpo.Length);
                using (var resp = (HttpWebResponse)r.GetResponse())
                using (var lector = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    var d = new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string, object>>(lector.ReadToEnd());
                    Log("Respaldo guardado: " + d["archivo"] + " (en la carpeta respaldos).");
                }
            }
            catch (WebException e)
            {
                var resp = e.Response as HttpWebResponse;
                if (resp != null && resp.StatusCode == HttpStatusCode.Unauthorized) Log("La app pide iniciar sesión: haz el respaldo desde la página (Ajustes → Respaldos).");
                else throw new IOException("No se pudo respaldar: " + e.Message);
            }
        }

        void HacerActualizacion()
        {
            var texto = Credenciales.Leer(Ajustes.CredClave);
            if (string.IsNullOrEmpty(texto))
            {
                texto = Pedido("Clave del paquete", "Pega la clave de instalación del Asistente de Compras (empieza por asc1_) o la ruta del archivo .txt que la tiene. Se guardará en el Administrador de credenciales de Windows.");
                if (string.IsNullOrEmpty(texto)) { Log("Actualización cancelada."); return; }
            }
            texto = Paquete.NormalizarClave(texto);
            var clave = Paquete.ClaveDeTexto(texto);
            Log("Descargando de GitHub (rama " + Ajustes.Rama + ")…");
            var paquete = GitHub.BajarPaquete(() => Pedido("Acceso a GitHub", "El repositorio es privado. Escribe una clave de acceso (token) de GitHub con permiso de solo lectura. Se guardará en el Administrador de credenciales de Windows."));
            var hecha = Actualizar.Ejecutar(sv, paquete, clave, Log);
            Credenciales.Guardar(Ajustes.CredClave, texto);
            if (hecha != null) BeginInvoke((Action)(() => version.Text = Etiqueta()));
        }

        string Pedido(string titulo, string explicacion)
        {
            return (string)Invoke((Func<string>)(() => Dialogo.Pedir(this, titulo, explicacion, true)));
        }

        void Log(string t)
        {
            if (InvokeRequired) { BeginInvoke((Action<string>)Log, t); return; }
            registro.AppendText((registro.TextLength > 0 ? "\r\n" : "") + DateTime.Now.ToString("HH:mm:ss") + "  " + t.Replace("\n", "\r\n"));
        }

        void Tarea(string aviso, Action trabajo)
        {
            if (ocupado) return;
            ocupado = true;
            Pintar(null, aviso);
            var h = new Thread(() =>
            {
                try { trabajo(); }
                catch (Exception e) { Log("Error: " + e.Message); }
                finally { ocupado = false; try { BeginInvoke((Action)Refrescar); } catch (Exception) { } }
            }) { IsBackground = true };
            h.Start();
        }

        void Refrescar()
        {
            if (ocupado || consultando) return;
            consultando = true;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                bool on = false; string red = null;
                try { on = sv.Encendido(); if (on) red = sv.UrlRed(); } catch (Exception) { }
                consultando = false;
                try { BeginInvoke((Action)(() => { if (!ocupado) { Pintar(on, on ? "Encendido" : "Apagado"); direccion.Text = on ? "En esta PC: " + sv.Url + "   ·   Desde otra PC: " + red : ""; } })); } catch (Exception) { }
            });
        }

        void Pintar(bool? on, string texto)
        {
            estado.Text = texto;
            using (var bmp = new Bitmap(12, 12))
            {
                using (var g = Graphics.FromImage(bmp))
                using (var b = new SolidBrush(on == null ? Color.Goldenrod : on.Value ? Tema.Verde : Tema.Apagado))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.FillEllipse(b, 1, 1, 10, 10);
                }
                var viejo = punto.Image; punto.Image = (Image)bmp.Clone(); if (viejo != null) viejo.Dispose();
            }
            var libre = on != null;
            iniciar.Enabled = libre && !on.Value;
            apagar.Enabled = libre && on.Value;
            reiniciar.Enabled = libre && on.Value;
            abrir.Enabled = libre && on.Value;
            respaldar.Enabled = libre;
            actualizar.Enabled = libre;
        }

        /// <summary>Foto de la ventana (para comprobar cómo se ve).</summary>
        public void Captura(string ruta, bool encendido)
        {
            ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; Location = new Point(-3000, -3000);
            Show();
            reloj.Stop();
            Pintar(encendido, encendido ? "Encendido" : "Apagado");
            if (encendido) { direccion.Text = "En esta PC: " + sv.Url + "   ·   Desde otra PC: " + sv.UrlRed(); version.Text = "Versión 20261202-1500-abc1234"; Log("Programa encendido en " + sv.Url + "."); }
            Application.DoEvents();
            using (var b = new Bitmap(Width, Height))
            {
                DrawToBitmap(b, new Rectangle(0, 0, Width, Height));
                b.Save(ruta);
            }
        }
    }

    static class ProgramaPanel
    {
        public static string Argumento(string[] a, string n)
        {
            var i = Array.IndexOf(a, n);
            return i >= 0 && i + 1 < a.Length ? a[i + 1] : null;
        }

        public static int PuertoDe(string raiz)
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

        [STAThread]
        static int Main(string[] a)
        {
            var raiz = Path.GetDirectoryName(Application.ExecutablePath);
            if (Argumento(a, "--raiz") != null) raiz = Path.GetFullPath(Argumento(a, "--raiz"));
            var sv = new Servidor(raiz, PuertoDe(raiz));
            var salida = Argumento(a, "--log");
            Action<string> log = t =>
            {
                if (salida != null) lock (a) File.AppendAllText(salida, t + Environment.NewLine, Encoding.UTF8);
            };
            try
            {
                // Órdenes sin ventana, para publicar, para el arranque al iniciar sesión y para las pruebas. Los secretos nunca se imprimen.
                if (a.Contains("--generar-clave"))
                {
                    if (Credenciales.Leer(Ajustes.CredClave) != null) { log("La clave ya existía: no se cambió."); return 0; }
                    var k = Paquete.ClaveATexto(Paquete.ClaveNueva());
                    var destino = Argumento(a, "--generar-clave");
                    if (File.Exists(destino)) throw new IOException("Ya existe " + destino);
                    File.WriteAllText(destino, k + Environment.NewLine, Encoding.ASCII);
                    Credenciales.Guardar(Ajustes.CredClave, k);
                    log("Clave creada.");
                    return 0;
                }
                if (a.Contains("--cifrar"))
                {
                    var c = Credenciales.Leer(Ajustes.CredClave);
                    if (c == null) throw new IOException("No hay clave guardada: usa --generar-clave.");
                    File.WriteAllBytes(Argumento(a, "--a"), Paquete.Cifrar(File.ReadAllBytes(Argumento(a, "--cifrar")), Paquete.ClaveDeTexto(c)));
                    return 0;
                }
                if (a.Contains("--actualizar"))
                {
                    var c = Credenciales.Leer(Ajustes.CredClave);
                    if (c == null) throw new IOException("No hay clave guardada.");
                    var desde = Argumento(a, "--desde");
                    var p = desde != null ? File.ReadAllBytes(desde) : GitHub.BajarPaquete(null);
                    Actualizar.Ejecutar(sv, p, Paquete.ClaveDeTexto(c), log);
                    return 0;
                }
                if (a.Contains("--iniciar")) { sv.Iniciar(); if (!sv.EsperarArriba(120)) throw new IOException(sv.FinDelLog(12)); log("encendido"); return 0; }
                if (a.Contains("--apagar")) { sv.Apagar(); log("apagado"); return 0; }
                if (a.Contains("--estado")) { log(sv.Encendido() ? "encendido" : "apagado"); return 0; }
                if (a.Contains("--respaldar")) { sv.CopiaDeBase("manual", log); return 0; }
            }
            catch (Exception e)
            {
                log("ERROR: " + e.Message);
                return 1;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (a.Contains("--captura"))
            {
                using (var v = new VentanaPanel(sv)) v.Captura(Argumento(a, "--captura"), a.Contains("--encendido"));
                return 0;
            }
            bool primera;
            using (var m = new Mutex(true, "AsistenteCompras.Panel." + sv.Puerto, out primera))
            {
                if (!primera) { MessageBox.Show("El panel del Asistente de Compras ya está abierto.", Ajustes.Nombre); return 0; }
                Application.Run(new VentanaPanel(sv));
            }
            return 0;
        }
    }
}
