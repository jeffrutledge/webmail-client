self:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.webmail-client;
  inherit (lib) mkOption types;
  optionalFile =
    description:
    mkOption {
      type = types.nullOr types.str;
      default = null;
      inherit description;
    };
  url = "http://localhost:${toString cfg.port}";
  browserCommand =
    let
      last = lib.last cfg.browser;
    in
    if cfg.browser != [ ] && lib.hasSuffix "=" last then
      lib.init cfg.browser ++ [ "${last}${url}/" ]
    else
      cfg.browser ++ [ "${url}/" ];
  launcher = pkgs.writeShellApplication {
    name = "webmail-client-open";
    runtimeInputs = [
      pkgs.curl
      pkgs.xdg-utils
    ];
    text = ''
      # The service may have stopped (e.g. after a failure), so start it first.
      systemctl --user start webmail-client.service || true
      for _ in $(seq 50); do
        curl --silent --fail --max-time 1 --output /dev/null "${url}/" && break
        sleep 0.2
      done
      exec ${lib.escapeShellArgs browserCommand}
    '';
  };
in
{
  options.services.webmail-client = {
    enable = lib.mkEnableOption "webmail-client, a Gmail web client with vim-style navigation";
    package = mkOption {
      type = types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "webmail-client.packages.\${system}.default";
      description = "The webmail-client package to run.";
    };
    port = mkOption {
      type = types.port;
      default = 8787;
      description = ''
        Port on 127.0.0.1. Add http://localhost:<port>/auth/callback to the
        OAuth client's authorized redirect URIs.
      '';
    };
    clientIdFile = optionalFile "File containing the OAuth client ID, e.g. an agenix secret path.";
    clientSecretFile = optionalFile "File containing the OAuth client secret, e.g. an agenix secret path.";
    trustedSendersFile = optionalFile ''
      Text file for the "always show images" sender list, e.g. in a git
      checkout. A string, not a Nix path, so it stays writable. `~` is expanded.
    '';
    themeFile = optionalFile "CSS file overriding the app's colors (see docs/theme-example.css). `~` is expanded.";
    browser = mkOption {
      type = types.listOf types.str;
      default = [ "xdg-open" ];
      example = [
        "firefox"
        "--new-window"
      ];
      description = ''
        Command `webmail-client-open` opens the app with; the URL is appended,
        or joined to the last argument if it ends in `=` (e.g.
        `[ "chromium" "--app=" ]`). The default uses the default browser,
        which usually opens a tab in its last window.
      '';
    };
    desktopEntry = mkOption {
      type = types.bool;
      default = true;
      description = ''
        Install `webmail-client-open`, which starts the service if needed and
        opens the app in the default browser, and a "Webmail" desktop entry
        for it (for application launchers such as rofi's drun).
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = lib.optional cfg.desktopEntry launcher;

    xdg.desktopEntries = lib.mkIf cfg.desktopEntry {
      webmail-client = {
        name = "Webmail";
        genericName = "Email client";
        comment = "Gmail with vim-style navigation";
        exec = lib.getExe launcher;
        icon = "internet-mail";
        terminal = false;
        categories = [
          "Network"
          "Email"
        ];
      };
    };

    systemd.user.services.webmail-client = {
      Unit = {
        Description = "webmail-client Gmail web client";
        StartLimitIntervalSec = 120;
        StartLimitBurst = 5;
      };
      Service = {
        ExecStart = lib.getExe cfg.package;
        Environment = [
          "PORT=${toString cfg.port}"
          "APP_ORIGIN=http://localhost:${toString cfg.port}"
          "DATA_DIR=%S/webmail-client"
        ]
        ++ lib.optional (cfg.clientIdFile != null) "GOOGLE_CLIENT_ID_FILE=${cfg.clientIdFile}"
        ++ lib.optional (cfg.clientSecretFile != null) "GOOGLE_CLIENT_SECRET_FILE=${cfg.clientSecretFile}"
        ++ lib.optional (cfg.trustedSendersFile != null) "TRUSTED_SENDERS_FILE=${cfg.trustedSendersFile}"
        ++ lib.optional (cfg.themeFile != null) "THEME_FILE=${cfg.themeFile}";
        StateDirectory = "webmail-client";
        StateDirectoryMode = "0700";
        Restart = "on-failure";
        RestartSec = 5;
        NoNewPrivileges = true;
        RestrictAddressFamilies = [
          "AF_INET"
          "AF_INET6"
          "AF_UNIX"
        ];
      };
      Install.WantedBy = [ "default.target" ];
    };
  };
}
