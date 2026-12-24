#Requires -Version 7.2
. (Join-Path $PSScriptRoot 'research-env.ps1')

$atlasPaths = [ordered]@{}
foreach ($entry in @{
    Data = 'data/atlas'
    Database = 'data/atlas/postgres'
    Objects = 'data/atlas/objects'
    Config = 'config/atlas'
    Postgres = 'runtime/postgres/pgsql/bin'
    Restic = 'runtime/restic/restic.exe'
    Log = 'logs/atlas'
    Backup = 'data/atlas-backups'
    Cache = 'cache/restic'
}.GetEnumerator()) {
    $atlasPaths[$entry.Key] = Assert-ResearchPath (Join-Path $ResearchWorkspace.Root $entry.Value)
}
$AtlasWorkspace = [pscustomobject]$atlasPaths
$atlasLock = Get-Content (Join-Path $ResearchWorkspace.Source 'research/atlas-runtime-lock.json') -Raw | ConvertFrom-Json

function Invoke-AtlasPostgres {
    param([string]$Program, [string[]]$Arguments)
    $executable = Assert-ResearchPath (Join-Path $AtlasWorkspace.Postgres ($Program + '.exe'))
    & $executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL $Program failed with exit code $LASTEXITCODE" }
}

function Get-AtlasSecrets {
    $file = Join-Path $AtlasWorkspace.Config 'secrets.clixml'
    $protected = Import-Clixml -LiteralPath $file
    $values = @{}
    foreach ($key in $protected.Keys) {
        $values[$key] = [pscredential]::new('atlas', $protected[$key]).GetNetworkCredential().Password
    }
    return $values
}

function Set-AtlasConnection {
    param([hashtable]$Secrets, [string]$User = 'atlas_admin', [string]$Database = 'postgres')
    $env:PGHOST = '127.0.0.1'
    $env:PGPORT = '5438'
    $env:PGUSER = $User
    $env:PGDATABASE = $Database
    $env:PGPASSWORD = $Secrets[$User]
    $env:PGCONNECT_TIMEOUT = '5'
    $env:PGCLIENTENCODING = 'UTF8'
}

function Set-AtlasNodeEnvironment {
    param([hashtable]$Secrets, [switch]$Admin)
    foreach ($entry in @{ ATLAS_DATABASE_URL = 'atlas_app'; ATLAS_AUTH_DATABASE_URL = 'atlas_auth'; ATLAS_WORKER_DATABASE_URL = 'atlas_worker' }.GetEnumerator()) {
        $value = 'postgresql://' + $entry.Value + ':' + [Uri]::EscapeDataString($Secrets[$entry.Value]) + '@127.0.0.1:5438/xenolinguist_atlas'
        [Environment]::SetEnvironmentVariable($entry.Key, $value, 'Process')
    }
    if ($Admin) {
        $env:ATLAS_ADMIN_DATABASE_URL = 'postgresql://atlas_admin:' + [Uri]::EscapeDataString($Secrets.atlas_admin) + '@127.0.0.1:5438/xenolinguist_atlas'
    }
    $env:ATLAS_AUTH_SECRET = $Secrets.auth_secret
    $hmac = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($Secrets.auth_secret))
    try {
        $env:ATLAS_CONTROL_TOKEN = [Convert]::ToHexString($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes('xeno-atlas-local-control-1'))).ToLowerInvariant()
    } finally { $hmac.Dispose() }
    $env:NODE_ENV = 'production'
}

function Initialize-AtlasDatabase {
    param([hashtable]$Values, [string]$DatabaseDirectory)
    Set-AtlasConnection -Secrets $values
    $actual = & (Join-Path $AtlasWorkspace.Postgres 'psql.exe') -X -At -v ON_ERROR_STOP=1 -c 'SHOW data_directory'
    if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($actual.Trim()) -ne $DatabaseDirectory) { throw 'Connected database differs from the atlas cluster' }
    # Passwords are generated hexadecimal values. Only fixed role identifiers enter the bootstrap SQL.
    $commands = @()
    foreach ($role in @('atlas_app', 'atlas_auth', 'atlas_worker')) {
        if ($values[$role] -notmatch '^[a-f0-9]{64}$') { throw 'Invalid protected database credential' }
        $commands += 'DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ''{0}'') THEN CREATE ROLE {0} LOGIN PASSWORD ''{1}'' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF; END $$;' -f $role, $values[$role]
    }
    $commands += 'DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ''atlas_owner'') THEN CREATE ROLE atlas_owner NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$;'
    ($commands -join [Environment]::NewLine) | & (Join-Path $AtlasWorkspace.Postgres 'psql.exe') -X -v ON_ERROR_STOP=1 -q
    if ($LASTEXITCODE) { throw 'Database role bootstrap failed' }
    $exists = & (Join-Path $AtlasWorkspace.Postgres 'psql.exe') -X -At -v ON_ERROR_STOP=1 -c "SELECT 1 FROM pg_database WHERE datname='xenolinguist_atlas'"
    if ($LASTEXITCODE) { throw 'Could not inspect atlas database' }
    if ($exists -ne '1') {
        Invoke-AtlasPostgres -Program createdb -Arguments @('-O', 'atlas_owner', 'xenolinguist_atlas')
    }
    $sql = @'
REVOKE ALL ON DATABASE xenolinguist_atlas FROM PUBLIC;
GRANT CONNECT ON DATABASE xenolinguist_atlas TO atlas_app, atlas_auth, atlas_worker;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS atlas AUTHORIZATION atlas_owner;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION atlas_auth;
ALTER ROLE atlas_auth IN DATABASE xenolinguist_atlas SET search_path = auth, pg_catalog;
ALTER ROLE atlas_app IN DATABASE xenolinguist_atlas SET search_path = atlas, pg_catalog;
ALTER ROLE atlas_worker IN DATABASE xenolinguist_atlas SET search_path = atlas, pg_catalog;
'@
    $env:PGDATABASE = 'xenolinguist_atlas'
    $sql | & (Join-Path $AtlasWorkspace.Postgres 'psql.exe') -X -q -v ON_ERROR_STOP=1
    if ($LASTEXITCODE) { throw 'Atlas schemas failed to initialize' }
}
