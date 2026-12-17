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
        private const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Orrery";

        [STAThread]
        private static void Main(string[] args)
        {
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
        }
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
                Text = "卸载仅移除本机桌面客户端与快捷方式，你在云端账号中的学习笔记、错题和资料库均会安全保留。",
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
                Program.PerformUninstall(_installDir, _purgeCheck.Checked);
                MessageBox.Show("Orrery 桌面端已卸载完成。", "Orrery", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Close();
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
