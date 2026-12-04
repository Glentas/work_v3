param([switch]$Cpu)

$ErrorActionPreference = 'Stop'
$directory = Join-Path $PSScriptRoot '.llm'
$runtime = Join-Path $directory 'runtime'
$modelPath = Join-Path $directory 'qwen3-4b-instruct.gguf'
$modelHash = '85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9'
New-Item -ItemType Directory -Force $directory | Out-Null

if (!(Test-Path -LiteralPath (Join-Path $runtime 'llama-server.exe'))) {
    $build = 'b12986'
    $variant = if ($Cpu) { 'cpu' } else { 'vulkan' }
    $name = "llama-$build-bin-win-$variant-x64.zip"
    $release = Invoke-RestMethod "https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/$build"
    $asset = $release.assets | Where-Object name -eq $name | Select-Object -First 1
    if (!$asset.digest) { throw 'Не найдена контрольная сумма архива llama.cpp.' }
    $zip = Join-Path $directory $name
    curl.exe --fail --location --retry 2 $asset.browser_download_url --output $zip
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось скачать архив llama.cpp.' }
    if ('sha256:' + (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -ne $asset.digest) {
        throw 'Контрольная сумма архива llama.cpp не совпадает.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $runtime -Force
    Remove-Item -LiteralPath $zip
}

if (!(Test-Path -LiteralPath $modelPath)) {
    $partial = "$modelPath.download"
    $url = "https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:$modelHash"
    curl.exe --fail --location --retry 2 $url --output $partial
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось скачать веса Qwen3.' }
    if ((Get-FileHash -LiteralPath $partial).Hash.ToLowerInvariant() -ne $modelHash) {
        throw 'Контрольная сумма весов Qwen3 не совпадает.'
    }
    Move-Item -LiteralPath $partial -Destination $modelPath
}

Write-Output 'Локальная модель готова. Запустите python .\run_web.py.'
