# Runs the planner at http://localhost:8765 for testing.
# Only this computer can open it. You don't need this when you double-click index.html.
param([int]$Port = 8765)
$root = $PSScriptRoot
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.jpg' = 'image/jpeg'; '.woff2' = 'font/woff2' }
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Planner running at http://localhost:$Port"
while ($listener.IsListening) {
  $context = $listener.GetContext()
  try {
    $path = [uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
    if (-not $path) { $path = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $path))
    $type = $types[[IO.Path]::GetExtension($file)]
    if ($type -and $file.StartsWith($root + '\') -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $context.Response.ContentType = $type
      $context.Response.Headers.Add('Cache-Control', 'no-store')
      $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $context.Response.StatusCode = 404 }
  } catch { } finally { $context.Response.Close() }
}
