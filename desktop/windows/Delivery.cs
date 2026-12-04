using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;

namespace SalesCopilot;

internal sealed record PendingChat(string FilePath)
{
    public string FileName => Path.GetFileName(FilePath);
    public string Folder => Path.GetDirectoryName(FilePath)!;
}

internal static class Delivery
{
    private static readonly string Queue = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SalesCopilot", "Pending");
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(25)
    };
    internal const long ZipLimit = 32L * 1024 * 1024;

    internal static IReadOnlyList<PendingChat> Pending()
    {
        Directory.CreateDirectory(Queue);
        return Directory.EnumerateDirectories(Queue)
            .Where(path => Guid.TryParse(Path.GetFileName(path), out _))
            .Order()
            .SelectMany(path => Directory.EnumerateFiles(path).Where(file => Path.GetFileName(file) != ".source"))
            .Select(file => new PendingChat(file))
            .ToArray();
    }

    internal static async Task<PendingChat> Save(Stream input, string filename, CancellationToken cancellation)
    {
        filename = Path.GetFileName(filename);
        var limit = Path.GetExtension(filename).ToLowerInvariant() switch
        {
            ".zip" => ZipLimit,
            ".txt" or ".md" or ".csv" => 512 * 1024,
            _ => throw new InvalidDataException("请选择微信分享 ZIP、TXT、Markdown 或 CSV。"),
        };
        if (filename.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            throw new InvalidDataException("分享文件名称无法识别。");

        var id = Guid.NewGuid().ToString();
        var staging = Path.Combine(Queue, "." + id);
        var ready = Path.Combine(Queue, id);
        Directory.CreateDirectory(staging);
        try
        {
            var size = 0L;
            await using (var output = File.Create(Path.Combine(staging, filename)))
            {
                var buffer = new byte[64 * 1024];
                int length;
                while ((length = await input.ReadAsync(buffer, cancellation)) != 0)
                {
                    size += length;
                    if (size > limit) throw new InvalidDataException("聊天文件超过大小限制，请缩短分享范围。");
                    await output.WriteAsync(buffer.AsMemory(0, length), cancellation);
                }
                if (size == 0) throw new InvalidDataException("分享文件为空。");
            }
            Directory.Move(staging, ready);
            return new PendingChat(Path.Combine(ready, filename));
        }
        catch
        {
            Directory.Delete(staging, recursive: true);
            throw;
        }
    }

    internal static async Task<Receipt> Send(PendingChat item, string source, int port, CancellationToken cancellation)
    {
        var marker = Path.Combine(item.Folder, ".source");
        try
        {
            await using var initial = new FileStream(marker, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
            await using var writer = new StreamWriter(initial);
            await writer.WriteAsync(source.AsMemory(), cancellation);
        }
        catch (IOException) when (File.Exists(marker))
        {
            // Retrying a request keeps the source used before the first delivery.
        }
        var savedSource = await File.ReadAllTextAsync(marker, cancellation);
        if (savedSource is not ("wechat" or "wecom")) throw new InvalidDataException("待投递文件的来源无法识别。");

        using var data = new MultipartFormDataContent();
        data.Add(new StringContent(savedSource), "source");
        await using var input = File.OpenRead(item.FilePath);
        if (input.Length > ZipLimit) throw new InvalidDataException("分享文件超过 32 MB。");
        using var payload = new StreamContent(input);
        payload.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        data.Add(payload, "file", item.FileName);
        HttpResponseMessage result;
        try
        {
            result = await Client.PostAsync($"http://127.0.0.1:{port}/api/inbox", data, cancellation);
        }
        catch (HttpRequestException)
        {
            throw new IOException("无法连接本机销售助手。打开工作台后，可以重试这份文件。");
        }

        using (result)
        {
            Reply? reply;
            try { reply = await result.Content.ReadFromJsonAsync<Reply>(cancellation); }
            catch (System.Text.Json.JsonException) { reply = null; }
            if (result.StatusCode == HttpStatusCode.Created && reply?.Data is { } receipt && receipt.Chat.Id != Guid.Empty)
                return receipt;
            throw new IOException(reply?.Error?.Message ?? "销售助手未返回入箱回执，请查看本机工作台状态。");
        }
    }

    internal static void Remove(PendingChat item) => Directory.Delete(item.Folder, recursive: true);

    internal sealed record Receipt(Chat Chat, bool Duplicate);
    internal sealed record Chat(Guid Id, string Status, int SkippedCount);
    private sealed record Reply(Receipt? Data, Problem? Error);
    private sealed record Problem(string Message);
}
