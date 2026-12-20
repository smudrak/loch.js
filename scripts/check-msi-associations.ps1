param([switch]$Install)
$ErrorActionPreference = 'Stop'

# Read the actual MSI database, not just the WiX source/configuration.
$packages = @(Get-ChildItem 'src-tauri/target/release/bundle/msi/*.msi' -ErrorAction Stop)
if (!$packages.Count) { throw 'No built MSI found.' }
$config = Get-Content 'src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json
$installer = New-Object -ComObject WindowsInstaller.Installer
foreach ($package in $packages) {
    $database = $installer.OpenDatabase($package.FullName, 0)
    $view = $database.OpenView('SELECT `Root`, `Key`, `Name`, `Value` FROM `Registry`')
    $view.Execute()
    $registry = @{}
    while ($record = $view.Fetch()) {
        $registry["$($record.IntegerData(1))|$($record.StringData(2))|$($record.StringData(3))"] = $record.StringData(4)
    }
    $view.Close()
    $view = $database.OpenView('SELECT `FileName` FROM `File` WHERE `File` = ''Path''')
    $view.Execute()
    $record = $view.Fetch()
    if (!$record) { throw 'MSI main executable File id Path is missing.' }
    $binary = ($record.StringData(1) -split '\|')[-1]
    $view.Close()
    $applicationKey = "Software\Classes\Applications\$binary"
    $capabilities = "Software\$($config.identifier)\Capabilities"
    $expected = @(
        @($applicationKey, 'FriendlyAppName', $config.productName),
        @("$applicationKey\DefaultIcon", '', ('"[INSTALLDIR]{0}",0' -f $binary)),
        @("$applicationKey\shell\open\command", '', ('"[INSTALLDIR]{0}" "%1"' -f $binary)),
        @($capabilities, 'ApplicationName', $config.productName),
        @($capabilities, 'ApplicationDescription', '3D cave and mesh viewer'),
        @('Software\RegisteredApplications', $config.productName, $capabilities)
    )
    foreach ($extension in @('lox', 'stl', 'ply')) {
        $progId = "$($config.productName).$extension"
        $expected += ,@("Software\Classes\.$extension\OpenWithProgids", $progId, '')
        $expected += ,@("$applicationKey\SupportedTypes", ".$extension", '')
        $expected += ,@("$capabilities\FileAssociations", ".$extension", $progId)
        $view = $database.OpenView("SELECT ``ProgId`` FROM ``ProgId`` WHERE ``ProgId`` = '$progId'")
        $view.Execute()
        if (!$view.Fetch()) { throw "MSI is missing the ProgID referenced by Open With: $progId" }
        $view.Close()
    }
    foreach ($entry in $expected) {
        $key = "2|$($entry[0])|$($entry[1])" # HKLM, matching the per-machine MSI.
        if (!$registry.ContainsKey($key) -or $registry[$key] -cne $entry[2]) {
            throw "Incorrect/missing MSI registration: $key"
        }
    }
    $view = $database.OpenView('SELECT `Feature_` FROM `FeatureComponents` WHERE `Component_` = ''LochOpenWith''')
    $view.Execute()
    if (!$view.Fetch()) { throw 'Open With component is not included in an installer feature.' }
    $view.Close()
    $view = $database.OpenView('SELECT `Attributes` FROM `Component` WHERE `Component` = ''LochOpenWith''')
    $view.Execute()
    $record = $view.Fetch()
    $registryView = if ($record.IntegerData(1) -band 256) { [Microsoft.Win32.RegistryView]::Registry64 } else { [Microsoft.Win32.RegistryView]::Registry32 }
    $view.Close()
    Write-Host "Verified MSI registration tables: $($package.Name)"

    if ($Install) {
        # Used only on the disposable Windows CI runner. Leave local machines untouched by default.
        $installed = $false
        $log = Join-Path ([System.IO.Path]::GetTempPath()) "loch-msi-associations-$($package.BaseName).log"
        try {
            $process = Start-Process msiexec.exe -ArgumentList @('/i', "`"$($package.FullName)`"", '/qn', '/norestart', '/l*v', "`"$log`"") -PassThru -Wait
            if ($process.ExitCode -notin @(0, 3010)) { throw "MSI installation failed ($($process.ExitCode)); see $log" }
            $installed = $true
            $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, $registryView)
            try {
                foreach ($entry in $expected) {
                    $key = $baseKey.OpenSubKey($entry[0])
                    if (!$key) { throw "Installed registry key is missing: $($entry[0])" }
                    try {
                        $actual = $key.GetValue($entry[1], $null)
                        if ($entry[2].Contains('[INSTALLDIR]')) { continue } # Resolved paths are checked below.
                        if ($null -eq $actual -or $actual -cne $entry[2]) { throw "Incorrect installed registration: $($entry[0]) / $($entry[1])" }
                    } finally { $key.Dispose() }
                }
                $key = $baseKey.OpenSubKey("$applicationKey\shell\open\command")
                try { $command = $key.GetValue('') } finally { $key.Dispose() }
                if ($command -notmatch '^"([^"]+)" "%1"$' -or !(Test-Path -LiteralPath $Matches[1])) {
                    throw "Installed Open With command does not quote an existing executable: $command"
                }
                $executablePath = $Matches[1]
                if ([System.IO.Path]::GetFileName($executablePath) -cne $binary) { throw 'Installed Open With command uses the wrong executable.' }
                $key = $baseKey.OpenSubKey("$applicationKey\DefaultIcon")
                try { $icon = $key.GetValue('') } finally { $key.Dispose() }
                if ($icon -cne ('"{0}",0' -f $executablePath)) { throw "Installed Open With icon uses the wrong path: $icon" }
                Write-Host 'Verified installed Open With registrations and executable path.'
            } finally { $baseKey.Dispose() }
        } finally {
            if ($installed) {
                $process = Start-Process msiexec.exe -ArgumentList @('/x', "`"$($package.FullName)`"", '/qn', '/norestart') -PassThru -Wait
                if ($process.ExitCode -notin @(0, 3010)) { throw "MSI cleanup failed ($($process.ExitCode))." }
            }
        }
    }
}
