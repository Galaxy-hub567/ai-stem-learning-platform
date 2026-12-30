using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace OrreryUninstaller
{
    internal static class Program
    {
#if ORRERY_FULL
        private const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\OrreryFull";
        private const string MenuName = "Orrery 全量版";
        private const string InstallMarker = "orrery-full.install";
#else
        private const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Orrery";
#endif

        [STAThread]
        private static void Main(string[] args)
        {
#if ORRERY_FULL
            int parentId;
            if (args != null && args.Length == 3 && args[0] == "/CLEANUP" &&
                int.TryParse(args[1], out parentId))
            {
                FinishFullUninstall(parentId, args[2]);
                return;
            }
#endif
            bool silent = false;
            bool purgeData = false;
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase))
                        silent = true;
                    if (string.Equals(a, "/PURGE", StringComparison.OrdinalIgnoreCase))
                        purgeData = true;
                }
            }

            string installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');

            if (silent)
            {
                PerformUninstall(installDir, purgeData);
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UninstallForm(installDir));
        }

        internal static void PerformUninstall(string installDir, bool purgeUserData)
        {
#if ORRERY_FULL
            installDir = Path.GetFullPath(installDir);
            if (!HasFullInstallMarker(installDir))
                throw new InvalidOperationException("没有找到 Orrery 全量版的安装记录。");
            string appExe = Path.Combine(installDir, "Orrery.exe");
            foreach (var process in Process.GetProcessesByName("Orrery"))
            {
                using (process)
                {
                    string exe = null;
                    try { exe = process.MainModule.FileName; }
                    catch (System.ComponentModel.Win32Exception) { }
                    catch (InvalidOperationException) { }
                    if (string.Equals(exe, appExe, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("请先关闭 Orrery 全量版，然后再卸载。");
                }
            }

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), MenuName);
            File.Delete(Path.Combine(desktop, MenuName + ".lnk"));
            if (Directory.Exists(menu))
            {
                foreach (string link in new[] { MenuName + ".lnk", "卸载 " + MenuName + ".lnk", "Orrery 官网.lnk" })
                    File.Delete(Path.Combine(menu, link));
                if (Directory.GetFileSystemEntries(menu).Length == 0)
                    Directory.Delete(menu);
            }
            Registry.CurrentUser.DeleteSubKeyTree(UninstallRegPath, false);
            string helper = Path.Combine(Path.GetTempPath(), "OrreryFullCleanup-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(Application.ExecutablePath, helper, false);
            Process.Start(new ProcessStartInfo(helper,
                "/CLEANUP " + Process.GetCurrentProcess().Id + " \"" + installDir.TrimEnd('\\') + "\"")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
            });
#else
            // 1. Gracefully stop running Orrery.exe processes installed in this folder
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
                Thread.Sleep(250);
            }
            catch { }

            // 2. Remove Desktop & Start Menu shortcuts
            try
            {
                string desktopLnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "Orrery.lnk");
                if (File.Exists(desktopLnk)) File.Delete(desktopLnk);
            }
            catch { }

            try
            {
                string startMenuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    "Orrery");
                if (Directory.Exists(startMenuDir))
                    Directory.Delete(startMenuDir, true);
            }
            catch { }

            // 3. Remove Windows Apps & Features Uninstall registry key
            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(UninstallRegPath, false);
            }
            catch { }

            // 4. Optionally purge local WebView2 cache & session profile
            if (purgeUserData)
            {
                try
                {
                    string localData = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Orrery");
                    if (Directory.Exists(localData))
                        Directory.Delete(localData, true);
                }
                catch { }
            }

            // 5. Remove installed payload files right away (except self) and schedule folder cleanup
            string selfPath = Application.ExecutablePath;
            try
            {
                foreach (string file in Directory.GetFiles(installDir))
                {
                    if (!string.Equals(file, selfPath, StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Delete(file); } catch { }
                    }
                }
            }
            catch { }

            try
            {
                string safeDir = installDir.Replace("\"", "");
                Process.Start(new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = "/C ping 127.0.0.1 -n 2 > nul & rd /s /q \"" + safeDir + "\"",
                    WindowStyle = ProcessWindowStyle.Hidden,
                    CreateNoWindow = true,
                });
            }
            catch { }
#endif
        }

#if ORRERY_FULL
        private static bool HasFullInstallMarker(string installDir)
        {
            string marker = Path.Combine(installDir, InstallMarker);
            return File.Exists(marker) && File.ReadAllText(marker).Trim() == "Orrery Full";
        }

        private static void FinishFullUninstall(int parentId, string installDir)
        {
            try
            {
                using (var parent = Process.GetProcessById(parentId))
                    if (!parent.WaitForExit(60000)) return;
            }
            catch (ArgumentException) { }

            if (!HasFullInstallMarker(installDir)) return;
            foreach (string file in new[] { "Orrery.exe", "Orrery.ico", "Uninstall.exe", InstallMarker })
                File.Delete(Path.Combine(installDir, file));
            if (Directory.GetFileSystemEntries(installDir).Length == 0)
                Directory.Delete(installDir);
        }
#endif
    }

    internal sealed class UninstallForm : Form
    {
        private static readonly Color PaperBg = Color.FromArgb(246, 241, 231);
        private static readonly Color InkColor = Color.FromArgb(24, 22, 20);
        private static readonly Color MutedColor = Color.FromArgb(110, 104, 95);
        private static readonly Color Crimson = Color.FromArgb(178, 56, 48);

        private readonly string _installDir;
        private readonly CheckBox _purgeCheck;

        public UninstallForm(string installDir)
        {
            _installDir = installDir;
            Text = "卸载 Orrery 桌面端";
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ClientSize = new Size(440, 226);
            BackColor = PaperBg;

            try
            {
                string ico = Path.Combine(installDir, "Orrery.ico");
                if (File.Exists(ico)) Icon = new Icon(ico);
            }
            catch { }

            var title = new Label
            {
                Text = "确定要卸载 Orrery 桌面端吗？",
                Font = new Font("Microsoft YaHei UI", 12.5f, FontStyle.Bold),
                ForeColor = InkColor,
                AutoSize = true,
                Location = new Point(26, 26),
            };

            var desc = new Label
            {
#if ORRERY_FULL
                Text = "卸载将移除全量版程序与快捷方式。本机学习资料与云端账号数据均会保留。",
#else
                Text = "卸载仅移除本机桌面客户端与快捷方式，你在云端账号中的学习笔记、错题和资料库均会安全保留。",
#endif
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = MutedColor,
                Size = new Size(388, 46),
                Location = new Point(26, 62),
            };

            _purgeCheck = new CheckBox
            {
                Text = "同时清理本机离线缓存与登录状态",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = InkColor,
                AutoSize = true,
                Location = new Point(28, 120),
                Checked = false,
#if ORRERY_FULL
                Visible = false,
#endif
            };

            var uninstallBtn = new Button
            {
                Text = "确认卸载",
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                BackColor = Crimson,
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(116, 36),
                Location = new Point(182, 166),
                Cursor = Cursors.Hand,
            };
            uninstallBtn.FlatAppearance.BorderSize = 0;
            uninstallBtn.Click += (s, e) =>
            {
                uninstallBtn.Enabled = false;
                try
                {
                    Program.PerformUninstall(_installDir, _purgeCheck.Checked);
                    MessageBox.Show("Orrery 桌面端已卸载。", "Orrery", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    Close();
                }
                catch (Exception ex)
                {
                    MessageBox.Show(ex.Message, "卸载 Orrery", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    uninstallBtn.Enabled = true;
                }
            };

            var cancelBtn = new Button
            {
                Text = "取消",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                BackColor = Color.White,
                ForeColor = InkColor,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(100, 36),
                Location = new Point(312, 166),
                Cursor = Cursors.Hand,
            };
            cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(212, 204, 190);
            cancelBtn.Click += (s, e) => Close();

            Controls.Add(title);
            Controls.Add(desc);
            Controls.Add(_purgeCheck);
            Controls.Add(uninstallBtn);
            Controls.Add(cancelBtn);
        }
    }
}
