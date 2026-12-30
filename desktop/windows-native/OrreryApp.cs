using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OrreryDesktop
{
    internal static class Program
    {
        internal const string AppVersion = "7.0.1";
        internal const string DefaultCloudUrl = "https://orrerylab.vip/";
        private const string MutexName = "Local\\OrreryDesktopClient_v7_SingleInstance";

        private static string MigrateLegacyCloudUrl(string url)
        {
            Uri parsed;
            if (Uri.TryCreate(url, UriKind.Absolute, out parsed) &&
                parsed.Scheme == Uri.UriSchemeHttp && parsed.Host == "8.153.84.171" &&
                parsed.Port == 3210 && parsed.PathAndQuery == "/" &&
                parsed.Fragment.Length == 0 && parsed.UserInfo.Length == 0)
                return DefaultCloudUrl;
            return url;
        }

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        private static bool ActivateExistingWindow()
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len <= 0) return true;
                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.Contains("Orrery") && !title.Contains("安装") && !title.Contains("卸载"))
                {
                    found = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (found != IntPtr.Zero)
            {
                if (IsIconic(found)) ShowWindow(found, 9);
                SetForegroundWindow(found);
                return true;
            }
            return false;
        }

        internal static string ResolveStartUrl(string[] args)
        {
            // 1. CLI override: --url=https://...
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (a != null && a.StartsWith("--url=", StringComparison.OrdinalIgnoreCase))
                    {
                        string candidate = a.Substring(6).Trim();
                        if (Uri.IsWellFormedUriString(candidate, UriKind.Absolute))
                            return MigrateLegacyCloudUrl(candidate);
                    }
                }
            }

            // 2. Optional server.txt next to Orrery.exe
            try
            {
                string serverFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "server.txt");
                if (File.Exists(serverFile))
                {
                    string raw = File.ReadAllText(serverFile, Encoding.UTF8).Trim();
                    if (Uri.IsWellFormedUriString(raw, UriKind.Absolute) &&
                        (raw.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                         raw.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
                    {
                        return MigrateLegacyCloudUrl(raw.EndsWith("/") ? raw : raw + "/");
                    }
                }
            }
            catch { }

            return DefaultCloudUrl;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    ActivateExistingWindow();
                    return;
                }

                ServicePointManager.SecurityProtocol =
                    SecurityProtocolType.Tls12 | (SecurityProtocolType)3072;
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                string targetUrl = ResolveStartUrl(args);
                Application.Run(new OrreryMainForm(targetUrl));
            }
        }
    }

    internal sealed class OrreryMainForm : Form
    {
        private static readonly Color PaperBg = Color.FromArgb(246, 241, 231);
        private static readonly Color SurfaceBg = Color.FromArgb(255, 253, 249);
        private static readonly Color InkColor = Color.FromArgb(24, 22, 20);
        private static readonly Color MutedColor = Color.FromArgb(110, 104, 95);
        private static readonly Color Vermilion = Color.FromArgb(200, 90, 50);

        private readonly string _initialUrl;
        private string _activeUrl;
        private Uri _activeOrigin;
        private WebView2 _webView;
        private Panel _splashPanel;
        private Label _statusLabel;
        private Panel _errorPanel;
        private Label _errorDetailLabel;
        private bool _isFullscreen;
        private FormWindowState _prevWindowState;
        private FormBorderStyle _prevBorderStyle;
        private bool _firstLoaded;

        public OrreryMainForm(string initialUrl)
        {
            _initialUrl = initialUrl;
            _activeUrl = initialUrl;
            Uri.TryCreate(initialUrl, UriKind.Absolute, out _activeOrigin);

            Text = "Orrery · 高中数理化学习助手";
            StartPosition = FormStartPosition.CenterScreen;
            float dpiScale = 1.0f;
            try
            {
                using (var g = CreateGraphics())
                {
                    if (g.DpiX > 0) dpiScale = Math.Max(1.0f, g.DpiX / 96.0f);
                }
            }
            catch { }
            Rectangle wa = Screen.PrimaryScreen != null
                ? Screen.PrimaryScreen.WorkingArea
                : new Rectangle(0, 0, 1440, 900);
            int targetW = Math.Min((int)(wa.Width * 0.90), (int)(1340 * dpiScale));
            int targetH = Math.Min((int)(wa.Height * 0.90), (int)(860 * dpiScale));
            int minW = Math.Min((int)(900 * dpiScale), Math.Max(720, wa.Width - 40));
            int minH = Math.Min((int)(600 * dpiScale), Math.Max(520, wa.Height - 40));
            Size = new Size(Math.Max(minW, targetW), Math.Max(minH, targetH));
            MinimumSize = new Size(minW, minH);
            BackColor = PaperBg;
            KeyPreview = true;

            try
            {
                string icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Orrery.ico");
                if (File.Exists(icoPath))
                    Icon = new Icon(icoPath);
                else
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            BuildOverlayPanels();
            KeyDown += OnMainKeyDown;
            Shown += async (s, e) => await InitializeRuntimeAsync();
        }

        private void BuildOverlayPanels()
        {
            // Calm Archival Paper loading splash
            _splashPanel = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = PaperBg,
            };

            var splashCard = new TableLayoutPanel
            {
                AutoSize = true,
                ColumnCount = 1,
                RowCount = 3,
                BackColor = PaperBg,
            };

            var titleLbl = new Label
            {
                Text = "Orrery",
                Font = new Font("Georgia", 26f, FontStyle.Bold),
                ForeColor = InkColor,
                AutoSize = true,
                Anchor = AnchorStyles.None,
                Margin = new Padding(0, 0, 0, 8),
            };

            _statusLabel = new Label
            {
                Text = "正在连接 Orrery 云端科学书房…",
                Font = new Font("Microsoft YaHei UI", 10.5f),
                ForeColor = MutedColor,
                AutoSize = true,
                Anchor = AnchorStyles.None,
                Margin = new Padding(0, 0, 0, 18),
            };

            var progress = new ProgressBar
            {
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28,
                Width = 240,
                Height = 8,
                Anchor = AnchorStyles.None,
            };

            splashCard.Controls.Add(titleLbl, 0, 0);
            splashCard.Controls.Add(_statusLabel, 0, 1);
            splashCard.Controls.Add(progress, 0, 2);

            _splashPanel.Controls.Add(splashCard);
            _splashPanel.Resize += (s, e) =>
            {
                splashCard.Location = new Point(
                    Math.Max(0, (_splashPanel.ClientSize.Width - splashCard.Width) / 2),
                    Math.Max(0, (_splashPanel.ClientSize.Height - splashCard.Height) / 2));
            };

            // Clean offline / connection error recovery screen
            _errorPanel = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = PaperBg,
                Visible = false,
            };

            var errCard = new Panel
            {
                Size = new Size(460, 250),
                BackColor = SurfaceBg,
                Padding = new Padding(28),
            };
            errCard.Paint += (s, e) =>
            {
                using (var pen = new Pen(Color.FromArgb(224, 217, 204), 1f))
                    e.Graphics.DrawRectangle(pen, 0, 0, errCard.Width - 1, errCard.Height - 1);
            };

            var errTitle = new Label
            {
                Text = "暂时未能连接到 Orrery 服务器",
                Font = new Font("Microsoft YaHei UI", 13f, FontStyle.Bold),
                ForeColor = InkColor,
                AutoSize = true,
                Location = new Point(28, 28),
            };

            _errorDetailLabel = new Label
            {
                Text = "请检查当前网络连接是否畅通，或稍后点击下方按钮重新连接。",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = MutedColor,
                Size = new Size(404, 74),
                Location = new Point(28, 68),
            };

            var retryBtn = new Button
            {
                Text = "重新连接",
                Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold),
                BackColor = Vermilion,
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(132, 38),
                Location = new Point(28, 174),
                Cursor = Cursors.Hand,
            };
            retryBtn.FlatAppearance.BorderSize = 0;
            retryBtn.Click += (s, e) =>
            {
                _errorPanel.Visible = false;
                _splashPanel.Visible = true;
                _splashPanel.BringToFront();
                if (_webView != null && _webView.CoreWebView2 != null)
                    _webView.CoreWebView2.Navigate(_activeUrl);
            };

            var openBrowserBtn = new Button
            {
                Text = "在系统浏览器中打开",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                BackColor = PaperBg,
                ForeColor = InkColor,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(166, 38),
                Location = new Point(176, 174),
                Cursor = Cursors.Hand,
            };
            openBrowserBtn.FlatAppearance.BorderColor = Color.FromArgb(212, 204, 190);
            openBrowserBtn.Click += (s, e) => OpenExternalUrl(_activeUrl);

            errCard.Controls.Add(errTitle);
            errCard.Controls.Add(_errorDetailLabel);
            errCard.Controls.Add(retryBtn);
            errCard.Controls.Add(openBrowserBtn);

            _errorPanel.Controls.Add(errCard);
            _errorPanel.Resize += (s, e) =>
            {
                errCard.Location = new Point(
                    Math.Max(0, (_errorPanel.ClientSize.Width - errCard.Width) / 2),
                    Math.Max(0, (_errorPanel.ClientSize.Height - errCard.Height) / 2));
            };

            Controls.Add(_errorPanel);
            Controls.Add(_splashPanel);
            _splashPanel.BringToFront();
        }

        private async Task<string> DiscoverCanonicalUrlAsync(string bootstrapUrl)
        {
            // Future-proof seamless domain cutover:
            // When the Alibaba Cloud server publishes a verified HTTPS domain in /api/health
            // ("canonical_url": "https://..."), already-installed desktop clients automatically
            // migrate without requiring users to reinstall.
            try
            {
                Uri baseUri;
                if (!Uri.TryCreate(bootstrapUrl, UriKind.Absolute, out baseUri))
                    return bootstrapUrl;
                var healthUri = new Uri(baseUri, "/api/health");

                return await Task.Run(() =>
                {
                    try
                    {
                        var req = (HttpWebRequest)WebRequest.Create(healthUri);
                        req.Method = "GET";
                        req.Timeout = 1800;
                        req.ReadWriteTimeout = 1800;
                        req.UserAgent = "OrreryDesktop/" + Program.AppVersion;
                        using (var resp = (HttpWebResponse)req.GetResponse())
                        using (var stream = resp.GetResponseStream())
                        using (var reader = new StreamReader(stream, Encoding.UTF8))
                        {
                            string body = reader.ReadToEnd();
                            var m = Regex.Match(body, "\"canonical_url\"\\s*:\\s*\"(https?://[^\"]+)\"");
                            if (m.Success)
                            {
                                string discovered = m.Groups[1].Value.Trim();
                                Uri canonical;
                                if (Uri.TryCreate(discovered, UriKind.Absolute, out canonical) &&
                                    (canonical.Scheme == Uri.UriSchemeHttps ||
                                     (baseUri.Scheme == Uri.UriSchemeHttp && canonical.Scheme == Uri.UriSchemeHttp)) &&
                                    canonical.UserInfo.Length == 0)
                                    return discovered.EndsWith("/") ? discovered : discovered + "/";
                            }
                        }
                    }
                    catch { }
                    return bootstrapUrl;
                });
            }
            catch
            {
                return bootstrapUrl;
            }
        }

        private async Task InitializeRuntimeAsync()
        {
            _activeUrl = await DiscoverCanonicalUrlAsync(_initialUrl);
            Uri.TryCreate(_activeUrl, UriKind.Absolute, out _activeOrigin);

            try
            {
                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Orrery",
                    "WebView2Data");
                Directory.CreateDirectory(userDataDir);

                var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                _webView = new WebView2
                {
                    Dock = DockStyle.Fill,
                    DefaultBackgroundColor = PaperBg,
                };
                Controls.Add(_webView);
                _webView.SendToBack();

                await _webView.EnsureCoreWebView2Async(env);
                ConfigureCoreWebView2(_webView.CoreWebView2);

                _webView.CoreWebView2.Navigate(_activeUrl);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                HandleMissingWebView2();
            }
            catch (Exception ex)
            {
                _errorDetailLabel.Text =
                    "初始化桌面渲染引擎失败：" + ex.Message + "\r\n你可以重试，或直接点击右侧按钮在浏览器中打开 Orrery。";
                _splashPanel.Visible = false;
                _errorPanel.Visible = true;
                _errorPanel.BringToFront();
            }
        }

        private void ConfigureCoreWebView2(CoreWebView2 core)
        {
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.Settings.AreBrowserAcceleratorKeysEnabled = true;

            // Mark desktop runtime cleanly so web UI hides redundant "Download Desktop App" CTA
            string desktopMarker =
                "window.__ORRERY_DESKTOP_CLIENT__ = Object.freeze({ version: '" +
                Program.AppVersion + "', platform: 'windows', runtime: 'webview2' });";
            var ignoredTask = core.AddScriptToExecuteOnDocumentCreatedAsync(desktopMarker);
            if (ignoredTask != null) { }

            core.DocumentTitleChanged += (s, e) =>
            {
                string docTitle = core.DocumentTitle;
                if (!string.IsNullOrWhiteSpace(docTitle))
                    Text = docTitle;
            };

            core.NewWindowRequested += (s, e) =>
            {
                string target = e.Uri ?? "";
                if (string.IsNullOrWhiteSpace(target)) return;

                Uri parsed;
                if (Uri.TryCreate(target, UriKind.Absolute, out parsed))
                {
                    bool sameOrigin = _activeOrigin != null &&
                        string.Equals(parsed.Scheme, _activeOrigin.Scheme, StringComparison.OrdinalIgnoreCase) &&
                        string.Equals(parsed.Host, _activeOrigin.Host, StringComparison.OrdinalIgnoreCase) &&
                        parsed.Port == _activeOrigin.Port;

                    if (sameOrigin)
                    {
                        e.Handled = true;
                        core.Navigate(target);
                        return;
                    }
                    if (parsed.Scheme == "http" || parsed.Scheme == "https")
                    {
                        e.Handled = true;
                        OpenExternalUrl(target);
                    }
                }
            };

            core.NavigationCompleted += (s, e) =>
            {
                if (e.IsSuccess)
                {
                    _firstLoaded = true;
                    _splashPanel.Visible = false;
                    _errorPanel.Visible = false;
                    _webView.BringToFront();
                    return;
                }

                if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
                    return;

                if (!_firstLoaded || core.Source == "about:blank" || string.IsNullOrEmpty(core.Source))
                {
                    _errorDetailLabel.Text =
                        "连接地址：" + _activeUrl + "\r\n错误状态：" + e.WebErrorStatus +
                        "\r\n请确认网络畅通后点击「重新连接」。";
                    _splashPanel.Visible = false;
                    _errorPanel.Visible = true;
                    _errorPanel.BringToFront();
                }
            };
        }

        private void HandleMissingWebView2()
        {
            // Fallback gracefully to Edge/Chrome standalone app window if an older Win10 lacks WebView2 Runtime
            string[] browsers =
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            };
            foreach (string exe in browsers)
            {
                if (File.Exists(exe))
                {
                    string profile = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Orrery",
                        "AppProfile");
                    Directory.CreateDirectory(profile);
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exe,
                        Arguments = string.Format("--user-data-dir=\"{0}\" --app=\"{1}\" --window-size=1360,860", profile, _activeUrl),
                        UseShellExecute = false,
                    });
                    Close();
                    return;
                }
            }

            var res = MessageBox.Show(
                "当前系统缺少 Microsoft Edge WebView2 运行时。\r\n点击「确定」将打开微软官方下载页进行一键安装，点击「取消」则用默认浏览器访问 Orrery。",
                "Orrery 桌面端",
                MessageBoxButtons.OKCancel,
                MessageBoxIcon.Information);
            if (res == DialogResult.OK)
                OpenExternalUrl("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
            else
                OpenExternalUrl(_activeUrl);
            Close();
        }

        private void OnMainKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.F11)
            {
                ToggleFullscreen();
                e.Handled = true;
            }
            else if (e.KeyCode == Keys.F5 || (e.Control && e.KeyCode == Keys.R))
            {
                if (_webView != null && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.Reload();
                    e.Handled = true;
                }
            }
        }

        private void ToggleFullscreen()
        {
            if (!_isFullscreen)
            {
                _prevWindowState = WindowState;
                _prevBorderStyle = FormBorderStyle;
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Maximized;
                _isFullscreen = true;
            }
            else
            {
                FormBorderStyle = _prevBorderStyle;
                WindowState = _prevWindowState;
                _isFullscreen = false;
            }
        }

        private static void OpenExternalUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true,
                });
            }
            catch { }
        }
    }
}
