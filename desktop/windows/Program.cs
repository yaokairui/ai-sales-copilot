using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Windows.ApplicationModel.Activation;
using Windows.ApplicationModel.DataTransfer;
using Windows.ApplicationModel.DataTransfer.ShareTarget;
using Windows.Storage;

namespace SalesCopilot;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        ShareOperation? share = null;
        try
        {
            if (Windows.ApplicationModel.AppInstance.GetActivatedEventArgs() is ShareTargetActivatedEventArgs activated)
                share = activated.ShareOperation;
        }
        catch (COMException error) when (error.HResult == unchecked((int)0x80073D54))
        {
            // An unpackaged build can still open local files for development.
        }
        catch (COMException)
        {
            MessageBox.Show("无法获取 Windows 分享数据，请重新打开销售助手。", "销售助手");
            return;
        }
        Application.Run(new ReceiverWindow(share));
    }
}

internal sealed class ReceiverWindow : Form
{
    private readonly ShareOperation? share;
    private bool shareRetrieved;
    private bool busy;
    private readonly CancellationTokenSource cancellation = new();
    private readonly List<PendingChat> items = [];
    private readonly ComboBox source = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 130, AccessibleName = "聊天来源" };
    private readonly NumericUpDown port = new() { Minimum = 1, Maximum = 65535, Value = 3000, Width = 85, AccessibleName = "本机端口" };
    private readonly ListBox list = new() { Dock = DockStyle.Fill, IntegralHeight = false, AccessibleName = "待投递文件" };
    private readonly Label feedback = new() { AutoSize = true, Dock = DockStyle.Top, MaximumSize = new Size(530, 0) };
    private readonly Button add = new() { AutoSize = true, Text = "选取文件" };
    private readonly Button remove = new() { AutoSize = true, Text = "移除选中" };
    private readonly Button submit = new() { AutoSize = true, Text = "加入收件箱" };

    internal ReceiverWindow(ShareOperation? share)
    {
        this.share = share;
        Text = "销售助手";
        ClientSize = new Size(570, 350);
        MinimumSize = new Size(520, 350);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        source.Items.AddRange(["请选择来源", "个人微信", "企业微信"]);
        source.SelectedIndex = 0;
        source.SelectedIndexChanged += (_, _) => RefreshButtons();
        list.SelectedIndexChanged += (_, _) => RefreshButtons();
        add.Click += async (_, _) => await PickFiles();
        remove.Click += (_, _) => RemoveSelected();
        submit.Click += async (_, _) => await Submit();
        AcceptButton = submit;
        var inbox = new Button { AutoSize = true, Text = "打开收件箱" };
        inbox.Click += (_, _) => OpenInbox();

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), RowCount = 5, ColumnCount = 1 };
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        Controls.Add(layout);
        layout.Controls.Add(new Label { Text = "发送到聊天收件箱", AutoSize = true, Font = new Font(Font, FontStyle.Bold), Margin = new Padding(4, 4, 4, 12) }, 0, 0);
        var input = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true };
        input.Controls.AddRange([source, new Label { Text = "端口", AutoSize = true, Margin = new Padding(12, 7, 3, 0) }, port]);
        layout.Controls.Add(input, 0, 1);
        layout.Controls.Add(list, 0, 2);
        layout.Controls.Add(feedback, 0, 3);
        var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true };
        actions.Controls.AddRange([add, remove, inbox, submit]);
        layout.Controls.Add(actions, 0, 4);
        RefreshButtons();
    }

    protected override async void OnShown(EventArgs args)
    {
        base.OnShown(args);
        try
        {
            items.AddRange(Delivery.Pending());
            RefreshList();
            if (share is not null) await ReceiveShare();
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or COMException)
        {
            feedback.Text = error.Message;
        }
    }

    private async Task ReceiveShare()
    {
        if (share is null) return;
        SetBusy(true);
        try
        {
            share.ReportStarted();
            if (!share.Data.Contains(StandardDataFormats.StorageItems))
            {
                share.ReportError("请分享聊天文件。");
                feedback.Text = "请分享聊天文件。";
                return;
            }
            var files = (await share.Data.GetStorageItemsAsync()).OfType<StorageFile>().ToArray();
            var before = items.Count;
            foreach (var file in files)
            {
                try
                {
                    using var stream = (await file.OpenReadAsync()).AsStreamForRead();
                    items.Add(await Delivery.Save(stream, file.Name, cancellation.Token));
                }
                catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or COMException)
                {
                    feedback.Text = error.Message;
                }
            }
            if (items.Count == before)
            {
                if (string.IsNullOrEmpty(feedback.Text)) feedback.Text = "没有可读取的聊天文件。";
                share.ReportError(feedback.Text);
                return;
            }
            share.ReportDataRetrieved();
            shareRetrieved = true;
        }
        finally
        {
            SetBusy(false);
            RefreshList();
        }
    }

    private async Task PickFiles()
    {
        using var picker = new OpenFileDialog { Multiselect = true, Filter = "聊天文件|*.zip;*.txt;*.md;*.csv" };
        if (picker.ShowDialog(this) != DialogResult.OK) return;
        SetBusy(true);
        try
        {
            foreach (var file in picker.FileNames)
            {
                try
                {
                    await using var stream = File.OpenRead(file);
                    items.Add(await Delivery.Save(stream, Path.GetFileName(file), cancellation.Token));
                }
                catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException)
                {
                    feedback.Text = error.Message;
                }
            }
        }
        finally
        {
            SetBusy(false);
            RefreshList();
        }
    }

    private async Task Submit()
    {
        if (busy || source.SelectedIndex < 1) return;
        var selected = source.SelectedIndex == 1 ? "wechat" : "wecom";
        var target = (int)port.Value;
        SetBusy(true);
        var delivered = 0;
        var repeated = 0;
        var skipped = 0;
        var errors = new List<string>();
        try
        {
            foreach (var item in items.ToArray())
            {
                try
                {
                    var receipt = await Delivery.Send(item, selected, target, cancellation.Token);
                    Delivery.Remove(item);
                    items.Remove(item);
                    if (receipt.Duplicate) repeated++;
                    else
                    {
                        delivered++;
                        skipped += receipt.Chat.SkippedCount;
                    }
                }
                catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or OperationCanceledException)
                {
                    errors.Add(item.FileName + "　" + error.Message);
                }
            }
            var summary = $"新入箱 {delivered} 份" + (repeated > 0 ? $"，已有 {repeated} 份" : "")
                + (skipped > 0 ? $"，跳过 {skipped} 条附件或系统消息" : "");
            feedback.Text = string.Join(Environment.NewLine, new[] { summary }.Concat(errors));
        }
        finally
        {
            SetBusy(false);
            RefreshList();
        }
    }

    private void RemoveSelected()
    {
        if (list.SelectedIndex < 0) return;
        if (MessageBox.Show(this, "移除这份待投递聊天？", Text, MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        try
        {
            var item = items[list.SelectedIndex];
            Delivery.Remove(item);
            items.Remove(item);
            RefreshList();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            feedback.Text = error.Message;
        }
    }

    private void OpenInbox()
    {
        try { Process.Start(new ProcessStartInfo($"http://127.0.0.1:{port.Value}/inbox") { UseShellExecute = true }); }
        catch (Win32Exception) { feedback.Text = "无法打开本机工作台，请检查浏览器。"; }
    }

    private void RefreshList()
    {
        list.Items.Clear();
        list.Items.AddRange(items.Select(item => (object)item.FileName).ToArray());
        RefreshButtons();
    }

    private void SetBusy(bool active)
    {
        busy = active;
        RefreshButtons();
    }

    private void RefreshButtons()
    {
        source.Enabled = port.Enabled = add.Enabled = !busy;
        remove.Enabled = !busy && list.SelectedIndex >= 0;
        submit.Enabled = !busy && source.SelectedIndex > 0 && items.Count > 0;
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        if (busy)
        {
            args.Cancel = true;
            return;
        }
        if (shareRetrieved)
        {
            try { share?.ReportCompleted(); }
            catch (COMException) { /* The share panel may already have been dismissed. */ }
        }
        cancellation.Dispose();
        base.OnFormClosing(args);
    }
}
