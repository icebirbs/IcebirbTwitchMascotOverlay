using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Icebirb's Chat Mascots")]
[assembly: AssemblyDescription("Icebirb's Chat Mascots Background Server & System Tray")]
[assembly: AssemblyProduct("Icebirb's Chat Mascots")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyFileVersion("2.0.0.0")]

namespace IcebirbsChatMascots
{
    internal static class NativeJob
    {
        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

        public static IntPtr CreateKillOnCloseJob()
        {
            IntPtr hJob = CreateJobObject(IntPtr.Zero, null);
            if (hJob == IntPtr.Zero) return IntPtr.Zero;

            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, ptr, (uint)length))
                {
                    CloseHandle(hJob);
                    return IntPtr.Zero;
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
            return hJob;
        }

        public static void AttachProcess(IntPtr hJob, Process proc)
        {
            if (hJob == IntPtr.Zero || proc == null) return;
            try
            {
                AssignProcessToJobObject(hJob, proc.Handle);
            }
            catch
            {
            }
        }
    }

    internal sealed class TrayApplicationContext : ApplicationContext
    {
        private const string RunRegistryKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunRegistryValueName = "IcebirbsChatMascots";

        private readonly string _rootDir;
        private readonly string _logPath;
        private readonly int _port;
        private readonly bool _silentStartup;
        private readonly IntPtr _jobHandle;
        private readonly object _logLock = new object();

        private NotifyIcon _trayIcon;
        private ContextMenuStrip _menu;
        private ToolStripMenuItem _statusItem;
        private ToolStripMenuItem _startupItem;
        private Process _nodeProcess;
        private volatile bool _isExiting;

        public TrayApplicationContext(string rootDir, int port, bool silentStartup)
        {
            _rootDir = rootDir;
            _port = port;
            _silentStartup = silentStartup;
            _jobHandle = NativeJob.CreateKillOnCloseJob();

            string logDir = Path.Combine(_rootDir, "logs");
            try
            {
                if (!Directory.Exists(logDir)) Directory.CreateDirectory(logDir);
            }
            catch
            {
            }
            _logPath = Path.Combine(logDir, "server.log");
            RotateLogIfLarge();

            BuildTrayUi();

            SystemEvents.SessionEnding += OnSessionEnding;
            Application.ApplicationExit += OnApplicationExit;

            if (!StartNodeServer(true))
            {
                return;
            }

            Thread readyThread = new Thread(WaitForServerAndGreet);
            readyThread.IsBackground = true;
            readyThread.Start();
        }

        private string DashboardUrl
        {
            get { return String.Format("http://localhost:{0}/config", _port); }
        }

        private string OverlayUrl
        {
            get { return String.Format("http://localhost:{0}/overlay", _port); }
        }

        private void RotateLogIfLarge()
        {
            try
            {
                if (File.Exists(_logPath))
                {
                    FileInfo fi = new FileInfo(_logPath);
                    if (fi.Length > 512 * 1024)
                    {
                        File.WriteAllText(_logPath, String.Format("[{0}] Log rotated.\r\n", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
                    }
                }
            }
            catch
            {
            }
        }

        private void AppendLog(string line)
        {
            if (String.IsNullOrEmpty(line)) return;
            lock (_logLock)
            {
                try
                {
                    File.AppendAllText(_logPath, String.Format("[{0}] {1}\r\n", DateTime.Now.ToString("HH:mm:ss"), line));
                }
                catch
                {
                }
            }
        }

        private Icon LoadAppIcon()
        {
            string icoPath = Path.Combine(_rootDir, "public", "logo.ico");
            if (File.Exists(icoPath))
            {
                try
                {
                    return new Icon(icoPath);
                }
                catch
                {
                }
            }
            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null) return exeIcon;
            }
            catch
            {
            }
            return SystemIcons.Application;
        }

        private void BuildTrayUi()
        {
            _menu = new ContextMenuStrip();

            _statusItem = new ToolStripMenuItem(String.Format("Icebirb's Chat Mascots (Port {0})", _port));
            _statusItem.Enabled = false;
            _menu.Items.Add(_statusItem);
            _menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem openConfigItem = new ToolStripMenuItem("Open Config Dashboard", null, delegate { OpenUrl(DashboardUrl); });
            openConfigItem.Font = new Font(_menu.Font, FontStyle.Bold);
            _menu.Items.Add(openConfigItem);

            _menu.Items.Add(new ToolStripMenuItem("Copy OBS Browser Source URL", null, delegate { CopyObsUrl(); }));
            _menu.Items.Add(new ToolStripMenuItem("Open Overlay Preview in Browser", null, delegate { OpenUrl(OverlayUrl); }));
            _menu.Items.Add(new ToolStripSeparator());

            _menu.Items.Add(new ToolStripMenuItem("Clear Active Mascots", null, delegate { ClearActiveMascots(); }));
            _menu.Items.Add(new ToolStripMenuItem("Restart Background Server", null, delegate { RestartServer(); }));

            _startupItem = new ToolStripMenuItem("Run Automatically at Windows Startup", null, delegate { ToggleRunAtStartup(); });
            _startupItem.Checked = IsRunAtStartupEnabled();
            _menu.Items.Add(_startupItem);

            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(new ToolStripMenuItem("Open App Folder", null, delegate { OpenFolder(_rootDir); }));
            _menu.Items.Add(new ToolStripMenuItem("View Server Log", null, delegate { OpenLogFile(); }));
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(new ToolStripMenuItem("Quit Icebirb's Chat Mascots", null, delegate { QuitApplication(); }));

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = LoadAppIcon();
            _trayIcon.Text = String.Format("Icebirb's Chat Mascots (localhost:{0})", _port);
            _trayIcon.ContextMenuStrip = _menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { OpenUrl(DashboardUrl); };
        }

        private static string ResolveNodeExecutable()
        {
            string envNode = Environment.GetEnvironmentVariable("NODE_EXE");
            if (!String.IsNullOrEmpty(envNode) && File.Exists(envNode))
            {
                return envNode;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < dirs.Length; i++)
            {
                try
                {
                    string candidate = Path.Combine(dirs[i].Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                }
            }

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };

            for (int i = 0; i < fallbacks.Length; i++)
            {
                if (!String.IsNullOrEmpty(fallbacks[i]) && File.Exists(fallbacks[i]))
                {
                    return fallbacks[i];
                }
            }

            string nvmHome = Environment.GetEnvironmentVariable("NVM_SYMLINK");
            if (!String.IsNullOrEmpty(nvmHome))
            {
                string nvmNode = Path.Combine(nvmHome, "node.exe");
                if (File.Exists(nvmNode)) return nvmNode;
            }

            return null;
        }

        private bool StartNodeServer(bool exitOnMissingNode)
        {
            if (IsServerHealthy(_port))
            {
                AppendLog("Detected server already responding on port " + _port);
                return true;
            }

            string serverScript = Path.Combine(_rootDir, "src", "server", "index.js");
            if (!File.Exists(serverScript))
            {
                MessageBox.Show(
                    "Could not find src\\server\\index.js in:\r\n" + _rootDir,
                    "Icebirb's Chat Mascots",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                QuitApplication();
                return false;
            }

            string nodeExe = ResolveNodeExecutable();
            if (String.IsNullOrEmpty(nodeExe))
            {
                DialogResult res = MessageBox.Show(
                    "Node.js was not found on this computer.\r\n\r\n" +
                    "Please run Setup.bat once to install Node.js automatically, or click Yes to open https://nodejs.org.",
                    "Icebirb's Chat Mascots — Node.js Required",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning
                );
                if (res == DialogResult.Yes)
                {
                    OpenUrl("https://nodejs.org/");
                }
                if (exitOnMissingNode)
                {
                    QuitApplication();
                }
                return false;
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = nodeExe;
                psi.Arguments = "\"" + serverScript + "\"";
                psi.WorkingDirectory = _rootDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.EnvironmentVariables["PORT"] = _port.ToString();

                Process proc = new Process();
                proc.StartInfo = psi;
                proc.EnableRaisingEvents = true;
                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!String.IsNullOrEmpty(e.Data)) AppendLog(e.Data);
                };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!String.IsNullOrEmpty(e.Data)) AppendLog("[ERR] " + e.Data);
                };
                proc.Exited += OnNodeProcessExited;

                proc.Start();
                NativeJob.AttachProcess(_jobHandle, proc);
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();

                _nodeProcess = proc;
                AppendLog("Started background Node server (PID " + proc.Id + ") on port " + _port);
                return true;
            }
            catch (Exception ex)
            {
                AppendLog("Failed to launch Node server: " + ex.Message);
                MessageBox.Show(
                    "Failed to start background server:\r\n" + ex.Message,
                    "Icebirb's Chat Mascots",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                if (exitOnMissingNode)
                {
                    QuitApplication();
                }
                return false;
            }
        }

        private void OnNodeProcessExited(object sender, EventArgs e)
        {
            if (_isExiting) return;
            AppendLog("Background Node server exited unexpectedly.");
            if (_trayIcon != null)
            {
                try
                {
                    _trayIcon.ShowBalloonTip(
                        3500,
                        "Icebirb's Chat Mascots",
                        "Background server stopped. Right-click the tray icon and choose 'Restart Background Server'.",
                        ToolTipIcon.Warning
                    );
                }
                catch
                {
                }
            }
        }

        private void StopNodeServer()
        {
            Process proc = _nodeProcess;
            _nodeProcess = null;
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    proc.Kill();
                    proc.WaitForExit(2000);
                }
            }
            catch
            {
            }
            finally
            {
                try { proc.Dispose(); } catch { }
            }
        }

        private void RestartServer()
        {
            AppendLog("Restarting background server...");
            StopNodeServer();
            Thread.Sleep(250);
            if (StartNodeServer(false))
            {
                ShowTip("Background server restarted.");
            }
        }

        private void WaitForServerAndGreet()
        {
            bool ready = false;
            for (int i = 0; i < 50; i++)
            {
                if (_isExiting) return;
                if (IsServerHealthy(_port))
                {
                    ready = true;
                    break;
                }
                Thread.Sleep(120);
            }

            if (_isExiting) return;

            if (ready)
            {
                if (!_silentStartup)
                {
                    OpenUrl(DashboardUrl);
                    ShowTip("Running in the background! Right-click the tray icon anytime for controls or to quit.");
                }
            }
            else if (!_silentStartup)
            {
                ShowTip("Server is taking longer than expected to respond. Right-click -> View Server Log for details.");
            }
        }

        public static bool IsServerHealthy(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(String.Format("http://127.0.0.1:{0}/api/config", port));
                req.Method = "GET";
                req.Timeout = 700;
                req.ReadWriteTimeout = 700;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode >= 200 && (int)resp.StatusCode < 400;
                }
            }
            catch
            {
                return false;
            }
        }

        private void ClearActiveMascots()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(String.Format("http://127.0.0.1:{0}/api/overlay/clear", _port));
                    req.Method = "POST";
                    req.ContentType = "application/json";
                    req.Timeout = 2000;
                    byte[] payload = Encoding.UTF8.GetBytes("{}");
                    req.ContentLength = payload.Length;
                    using (Stream st = req.GetRequestStream())
                    {
                        st.Write(payload, 0, payload.Length);
                    }
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode == 200)
                        {
                            ShowTip("Cleared active mascots from overlay.");
                        }
                    }
                }
                catch (Exception ex)
                {
                    AppendLog("Clear mascots request failed: " + ex.Message);
                }
            });
        }

        private void CopyObsUrl()
        {
            try
            {
                Clipboard.SetText(OverlayUrl);
                ShowTip("Copied OBS Browser Source URL:\r\n" + OverlayUrl);
            }
            catch
            {
            }
        }

        private bool IsRunAtStartupEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunRegistryKey, false))
                {
                    if (key == null) return false;
                    object val = key.GetValue(RunRegistryValueName);
                    return val != null && !String.IsNullOrEmpty(val.ToString());
                }
            }
            catch
            {
                return false;
            }
        }

        private void ToggleRunAtStartup()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunRegistryKey, true))
                {
                    if (key == null) return;
                    if (IsRunAtStartupEnabled())
                    {
                        key.DeleteValue(RunRegistryValueName, false);
                        _startupItem.Checked = false;
                        ShowTip("Disabled automatic launch at Windows startup.");
                    }
                    else
                    {
                        string cmd = "\"" + Application.ExecutablePath + "\" --silent";
                        key.SetValue(RunRegistryValueName, cmd);
                        _startupItem.Checked = true;
                        ShowTip("Enabled! Icebirb's Chat Mascots will start quietly in the tray when you sign in.");
                    }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Could not update Windows Startup setting:\r\n" + ex.Message,
                    "Icebirb's Chat Mascots",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
            }
        }

        private void ShowTip(string text)
        {
            if (_trayIcon == null) return;
            try
            {
                _trayIcon.ShowBalloonTip(2500, "Icebirb's Chat Mascots", text, ToolTipIcon.Info);
            }
            catch
            {
            }
        }

        public static void OpenUrl(string url)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(url);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch
            {
            }
        }

        private static void OpenFolder(string folderPath)
        {
            try
            {
                if (Directory.Exists(folderPath))
                {
                    Process.Start("explorer.exe", "\"" + folderPath + "\"");
                }
            }
            catch
            {
            }
        }

        private void OpenLogFile()
        {
            try
            {
                if (!File.Exists(_logPath))
                {
                    File.WriteAllText(_logPath, "");
                }
                Process.Start("notepad.exe", "\"" + _logPath + "\"");
            }
            catch
            {
            }
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            _isExiting = true;
            StopNodeServer();
        }

        private void OnApplicationExit(object sender, EventArgs e)
        {
            Cleanup();
        }

        private void Cleanup()
        {
            _isExiting = true;
            StopNodeServer();
            if (_trayIcon != null)
            {
                try
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                }
                catch
                {
                }
                _trayIcon = null;
            }
        }

        private void QuitApplication()
        {
            Cleanup();
            ExitThread();
            Application.Exit();
        }
    }

    internal static class Program
    {
        private static string ResolveAppRoot()
        {
            string exeDir = Path.GetDirectoryName(Application.ExecutablePath) ?? Environment.CurrentDirectory;
            if (File.Exists(Path.Combine(exeDir, "src", "server", "index.js")))
            {
                return exeDir;
            }
            string parentDir = Path.GetFullPath(Path.Combine(exeDir, ".."));
            if (File.Exists(Path.Combine(parentDir, "src", "server", "index.js")))
            {
                return parentDir;
            }
            return exeDir;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            try { NativeJob.SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            int port = 3000;
            string portEnv = Environment.GetEnvironmentVariable("PORT");
            if (!String.IsNullOrEmpty(portEnv))
            {
                int parsedPort;
                if (Int32.TryParse(portEnv, out parsedPort) && parsedPort > 0 && parsedPort < 65536)
                {
                    port = parsedPort;
                }
            }

            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    string a = (args[i] ?? "").Trim().ToLowerInvariant();
                    if (a == "--silent" || a == "--no-browser" || a == "/silent")
                    {
                        silent = true;
                    }
                }
            }

            bool createdNew;
            using (Mutex singleInstanceMutex = new Mutex(true, @"Local\IcebirbsChatMascots_TrayMutex_v2", out createdNew))
            {
                if (!createdNew)
                {
                    if (!silent)
                    {
                        TrayApplicationContext.OpenUrl(String.Format("http://localhost:{0}/config", port));
                    }
                    return;
                }

                string rootDir = ResolveAppRoot();
                Application.Run(new TrayApplicationContext(rootDir, port, silent));
            }
        }
    }
}
