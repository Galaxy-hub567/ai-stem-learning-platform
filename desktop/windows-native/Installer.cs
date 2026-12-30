using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace OrrerySetup
{
    internal static class Program
    {
#if ORRERY_FULL
        internal const string AppName = "Orrery 全量版";
        internal const string AppDisplayName = "Orrery 全量版 — 高中数理化学习助手";
        internal const string InstallName = "Orrery Full";
        internal const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\OrreryFull";
        internal const string InstallMarker = "orrery-full.install";
#else
        internal const string AppName = "Orrery";
        internal const string AppDisplayName = "Orrery — 高中数理化学习助手";
        internal const string InstallName = "Orrery";
        internal const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Orrery";
#endif
        internal const string AppVersion = "7.0.2";
        internal const string Publisher = "Orrery";
        internal const string PayloadResourceName = "Orrery.payload.zip";

        internal static string DefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                InstallName);
        }

        [STAThread]
        private static int Main(string[] args)
        {
            bool silent = false;
            bool skipShortcuts = false;
            bool skipRegistry = false;
            string customDir = null;

            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase))
                        silent = true;
                    else if (string.Equals(a, "/NOSHORTCUTS", StringComparison.OrdinalIgnoreCase))
                        skipShortcuts = true;
                    else if (string.Equals(a, "/NOREG", StringComparison.OrdinalIgnoreCase))
                        skipRegistry = true;
                    else if (a.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                        customDir = a.Substring(3).Trim().Trim('"');
                }
            }

            if (silent)
            {
                try
                {
                    string targetDir = string.IsNullOrWhiteSpace(customDir) ? DefaultInstallDir() : customDir;
                    InstallEngine.Execute(targetDir, !skipShortcuts, !skipShortcuts, !skipRegistry, null);
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.ToString());
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupWizardForm(customDir));
            return 0;
        }
    }

    internal static class InstallEngine
    {
        private static void Report(Action<int, string> reportProgress, int pct, string msg)
        {
            if (reportProgress != null) reportProgress(pct, msg);
        }

        public static void Execute(
            string targetDir,
            bool createDesktopShortcut,
            bool createStartMenuShortcut,
            bool registerUninstaller,
            Action<int, string> reportProgress)
        {
            if (string.IsNullOrWhiteSpace(targetDir))
                throw new ArgumentException("安装路径不能为空");

#if ORRERY_FULL
            targetDir = Path.GetFullPath(targetDir);
            string marker = Path.Combine(targetDir, Program.InstallMarker);
            bool ownedInstall = File.Exists(marker) && File.ReadAllText(marker).Trim() == "Orrery Full";
            if (Directory.Exists(targetDir) && !ownedInstall &&
                Directory.EnumerateFileSystemEntries(targetDir).Any())
                throw new InvalidOperationException("请为 Orrery 全量版选择空文件夹。");
#endif
            Report(reportProgress, 10, "正在检查运行中的 Orrery 进程…");
            StopRunningOrrery(targetDir);

            Report(reportProgress, 25, "正在准备安装目录…");
            Directory.CreateDirectory(targetDir);
#if ORRERY_FULL
            File.WriteAllText(marker, "Orrery Full\n");
#endif

            Report(reportProgress, 45, "正在解压 " + Program.AppName + " 的程序与运行组件…");
            long totalBytes = ExtractEmbeddedPayload(targetDir);

            string appExe = Path.Combine(targetDir, "Orrery.exe");
            string uninstallExe = Path.Combine(targetDir, "Uninstall.exe");
            string iconPath = Path.Combine(targetDir, "Orrery.ico");

            if (!File.Exists(appExe))
                throw new FileNotFoundException("安装包未包含主程序 Orrery.exe");

            if (createDesktopShortcut)
            {
                Report(reportProgress, 72, "正在创建桌面快捷方式…");
                string desktopLnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    Program.AppName + ".lnk");
                CreateShortcut(desktopLnk, appExe, targetDir, iconPath, "Orrery — 高中数理化实证交互学习平台");
            }

            if (createStartMenuShortcut)
            {
                Report(reportProgress, 84, "正在创建开始菜单快捷方式…");
                string startMenuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    Program.AppName);
                Directory.CreateDirectory(startMenuDir);
                CreateShortcut(
                    Path.Combine(startMenuDir, Program.AppName + ".lnk"),
                    appExe,
                    targetDir,
                    iconPath,
                    "Orrery — 高中数理化实证交互学习平台");
                if (File.Exists(uninstallExe))
                {
                    CreateShortcut(
                        Path.Combine(startMenuDir, "卸载 " + Program.AppName + ".lnk"),
                        uninstallExe,
                        targetDir,
                        iconPath,
                        "卸载 Orrery 桌面端");
                }
#if ORRERY_FULL
                CreateShortcut(Path.Combine(startMenuDir, "Orrery 官网.lnk"), appExe, targetDir,
                    iconPath, "打开 Orrery 官网", "--cloud");
#endif
            }

            if (registerUninstaller)
            {
                Report(reportProgress, 94, "正在注册 Windows 应用与卸载入口…");
                RegisterUninstallEntry(targetDir, iconPath, uninstallExe, totalBytes);
            }

            Report(reportProgress, 100, "安装完成！");
        }

        private static void StopRunningOrrery(string targetDir)
        {
#if ORRERY_FULL
            string installedExe = Path.Combine(targetDir, "Orrery.exe");
            foreach (var process in Process.GetProcessesByName("Orrery"))
            {
                using (process)
                {
                    string exe = null;
                    try { exe = process.MainModule.FileName; }
                    catch (System.ComponentModel.Win32Exception) { }
                    catch (InvalidOperationException) { }
                    if (string.Equals(exe, installedExe, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("请先关闭运行中的 Orrery 全量版，然后重试。");
                }
            }
#else
            try
            {
                foreach (var p in Process.GetProcessesByName("Orrery"))
                {
                    try
                    {
                        if (!p.HasExited)
                        {
                            p.CloseMainWindow();
                            if (!p.WaitForExit(1500))
                                p.Kill();
                        }
                    }
                    catch { }
                }
                Thread.Sleep(200);
            }
            catch { }
#endif
        }

        private static long ExtractEmbeddedPayload(string targetDir)
        {
            var asm = Assembly.GetExecutingAssembly();
            long totalBytes = 0;
            using (Stream resStream = asm.GetManifestResourceStream(Program.PayloadResourceName))
            {
                if (resStream == null)
                    throw new InvalidOperationException("安装包内部资源缺失：" + Program.PayloadResourceName);

                using (var archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                {
                    string rootFull = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";
                    foreach (var entry in archive.Entries)
                    {
                        if (string.IsNullOrEmpty(entry.Name))
                            continue;
                        string destPath = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                        if (!destPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidOperationException("非法压缩路径：" + entry.FullName);

                        string parent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parent))
                            Directory.CreateDirectory(parent);

#if ORRERY_FULL
                        string pendingFile = destPath + "." + Guid.NewGuid().ToString("N") + ".pending";
                        try
                        {
                            entry.ExtractToFile(pendingFile, false);
                            if (File.Exists(destPath))
                                File.Replace(pendingFile, destPath, null);
                            else
                                File.Move(pendingFile, destPath);
                        }
                        finally
                        {
                            if (File.Exists(pendingFile)) File.Delete(pendingFile);
                        }
#else
                        entry.ExtractToFile(destPath, true);
#endif
                        totalBytes += entry.Length;
                    }
                }
            }
            return totalBytes;
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workDir, string iconPath, string desc, string arguments = "")
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(lnkPath);
            shortcut.TargetPath = targetPath;
            shortcut.Arguments = arguments;
            shortcut.WorkingDirectory = workDir;
            shortcut.Description = desc;
            if (File.Exists(iconPath))
                shortcut.IconLocation = iconPath + ",0";
            shortcut.Save();
        }

        private static void RegisterUninstallEntry(string targetDir, string iconPath, string uninstallExe, long totalBytes)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(Program.UninstallRegPath))
            {
                if (key == null) return;
                key.SetValue("DisplayName", Program.AppDisplayName);
                key.SetValue("DisplayVersion", Program.AppVersion);
                key.SetValue("Publisher", Program.Publisher);
                key.SetValue("InstallLocation", targetDir);
                key.SetValue("DisplayIcon", File.Exists(iconPath) ? iconPath : Path.Combine(targetDir, "Orrery.exe"));
                key.SetValue("UninstallString", "\"" + uninstallExe + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstallExe + "\" /S");
                key.SetValue("EstimatedSize", (int)Math.Max(1024, totalBytes / 1024), RegistryValueKind.DWord);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }
    }

    internal sealed class SetupWizardForm : Form
    {
        private static readonly Color PaperBg = Color.FromArgb(246, 241, 231);
        private static readonly Color SurfaceBg = Color.FromArgb(255, 253, 249);
        private static readonly Color LineColor = Color.FromArgb(224, 217, 204);
        private static readonly Color InkColor = Color.FromArgb(24, 22, 20);
        private static readonly Color MutedColor = Color.FromArgb(110, 104, 95);
        private static readonly Color Vermilion = Color.FromArgb(200, 90, 50);

        private readonly TextBox _dirBox;
        private readonly Button _browseBtn;
        private readonly CheckBox _desktopCheck;
        private readonly CheckBox _startMenuCheck;
        private readonly CheckBox _launchCheck;
        private readonly ProgressBar _progressBar;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _closeBtn;
        private bool _installed;

        public SetupWizardForm(string customDir)
        {
            Text = Program.AppName + "安装向导 v" + Program.AppVersion;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = true;
            ClientSize = new Size(540, 392);
            BackColor = SurfaceBg;

            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                Icon = appIcon;
            }
            catch { }

            // Header banner
            var header = new Panel
            {
                Dock = DockStyle.Top,
                Height = 104,
                BackColor = PaperBg,
            };
            header.Paint += (s, e) =>
            {
                using (var pen = new Pen(LineColor, 1f))
                    e.Graphics.DrawLine(pen, 0, header.Height - 1, header.Width, header.Height - 1);
            };

            if (appIcon != null)
            {
                var pic = new PictureBox
                {
                    Image = appIcon.ToBitmap(),
                    SizeMode = PictureBoxSizeMode.Zoom,
                    Size = new Size(48, 48),
                    Location = new Point(28, 28),
                    BackColor = Color.Transparent,
                };
                header.Controls.Add(pic);
            }

            var headerTitle = new Label
            {
                Text = "安装 " + Program.AppName,
                Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold),
                ForeColor = InkColor,
                AutoSize = true,
                Location = new Point(92, 24),
            };
            var headerSub = new Label
            {
                Text = "高中数理化实证交互学习平台 · Windows 64位正式版 v" + Program.AppVersion + "（免管理员权限）",
                Font = new Font("Microsoft YaHei UI", 9f),
                ForeColor = MutedColor,
                AutoSize = true,
                Location = new Point(94, 58),
            };
            header.Controls.Add(headerTitle);
            header.Controls.Add(headerSub);

            // Body controls
            var dirLabel = new Label
            {
                Text = "安装位置",
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                ForeColor = InkColor,
                AutoSize = true,
                Location = new Point(28, 124),
            };

            _dirBox = new TextBox
            {
                Text = string.IsNullOrWhiteSpace(customDir) ? Program.DefaultInstallDir() : customDir,
                Font = new Font("Microsoft YaHei UI", 9.5f),
                Location = new Point(28, 150),
                Size = new Size(396, 28),
            };

            _browseBtn = new Button
            {
                Text = "更改…",
                Font = new Font("Microsoft YaHei UI", 9f),
                BackColor = PaperBg,
                ForeColor = InkColor,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(78, 28),
                Location = new Point(434, 149),
                Cursor = Cursors.Hand,
            };
            _browseBtn.FlatAppearance.BorderColor = LineColor;
            _browseBtn.Click += (s, e) =>
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "选择 Orrery 桌面端安装文件夹";
                    dlg.SelectedPath = _dirBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        string chosen = dlg.SelectedPath;
                        if (!string.Equals(Path.GetFileName(chosen.TrimEnd('\\')), Program.InstallName, StringComparison.OrdinalIgnoreCase))
                            chosen = Path.Combine(chosen, Program.InstallName);
                        _dirBox.Text = chosen;
                    }
                }
            };

            _desktopCheck = new CheckBox
            {
                Text = "创建桌面快捷方式（推荐）",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = InkColor,
                AutoSize = true,
                Checked = true,
                Location = new Point(28, 194),
            };

            _startMenuCheck = new CheckBox
            {
                Text = "添加到 Windows 开始菜单",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = InkColor,
                AutoSize = true,
                Checked = true,
                Location = new Point(28, 222),
            };

            _launchCheck = new CheckBox
            {
                Text = "安装完成后立即启动 Orrery",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = InkColor,
                AutoSize = true,
                Checked = true,
                Location = new Point(28, 250),
            };

            _statusLabel = new Label
            {
                Text = "免配置直连云端服务，支持多账号独立数据、本地离线镜像与自定义服务器切换。",
                Font = new Font("Microsoft YaHei UI", 8.8f),
                ForeColor = MutedColor,
                AutoSize = true,
                Location = new Point(28, 286),
            };

            _progressBar = new ProgressBar
            {
                Location = new Point(28, 310),
                Size = new Size(484, 10),
                Minimum = 0,
                Maximum = 100,
                Value = 0,
            };

            _installBtn = new Button
            {
                Text = "立即安装",
                Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold),
                BackColor = Vermilion,
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(132, 38),
                Location = new Point(268, 336),
                Cursor = Cursors.Hand,
            };
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Click += async (s, e) => await OnInstallClickAsync();

            _closeBtn = new Button
            {
                Text = "取消",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                BackColor = PaperBg,
                ForeColor = InkColor,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(100, 38),
                Location = new Point(412, 336),
                Cursor = Cursors.Hand,
            };
            _closeBtn.FlatAppearance.BorderColor = LineColor;
            _closeBtn.Click += (s, e) => Close();

            Controls.Add(header);
            Controls.Add(dirLabel);
            Controls.Add(_dirBox);
            Controls.Add(_browseBtn);
            Controls.Add(_desktopCheck);
            Controls.Add(_startMenuCheck);
            Controls.Add(_launchCheck);
            Controls.Add(_statusLabel);
            Controls.Add(_progressBar);
            Controls.Add(_installBtn);
            Controls.Add(_closeBtn);
        }

        private async Task OnInstallClickAsync()
        {
            if (_installed)
            {
                LaunchInstalledApp(_dirBox.Text.Trim());
                Close();
                return;
            }

            string targetDir = _dirBox.Text.Trim();
            if (string.IsNullOrWhiteSpace(targetDir))
            {
                MessageBox.Show(this, "请先选择有效的安装目录。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool makeDesktop = _desktopCheck.Checked;
            bool makeStart = _startMenuCheck.Checked;
            bool launchNow = _launchCheck.Checked;

            _installBtn.Enabled = false;
            _browseBtn.Enabled = false;
            _dirBox.Enabled = false;
            _desktopCheck.Enabled = false;
            _startMenuCheck.Enabled = false;
            _closeBtn.Enabled = false;

            try
            {
                await Task.Run(() =>
                {
                    InstallEngine.Execute(targetDir, makeDesktop, makeStart, true, (pct, msg) =>
                    {
                        if (InvokeRequired)
                        {
                            BeginInvoke((Action)(() =>
                            {
                                _progressBar.Value = Math.Min(100, Math.Max(0, pct));
                                _statusLabel.Text = msg;
                            }));
                        }
                    });
                });

                _installed = true;
                _progressBar.Value = 100;
                _statusLabel.Text = "安装成功！随时可从桌面或开始菜单打开 Orrery。";
                _installBtn.Text = "完成并启动";
                _installBtn.Enabled = true;
                _closeBtn.Text = "关闭";
                _closeBtn.Enabled = true;

                if (launchNow)
                {
                    LaunchInstalledApp(targetDir);
                    Close();
                }
            }
            catch (Exception ex)
            {
                _installBtn.Enabled = true;
                _browseBtn.Enabled = true;
                _dirBox.Enabled = true;
                _desktopCheck.Enabled = true;
                _startMenuCheck.Enabled = true;
                _closeBtn.Enabled = true;
                _statusLabel.Text = "安装失败：" + ex.Message;
                MessageBox.Show(this, "安装未能完成：\r\n" + ex.Message, "Orrery 安装向导", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void LaunchInstalledApp(string targetDir)
        {
            try
            {
                string exe = Path.Combine(targetDir, "Orrery.exe");
                if (File.Exists(exe))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exe,
                        WorkingDirectory = targetDir,
                        UseShellExecute = true,
                    });
                }
            }
            catch { }
        }
    }
}
