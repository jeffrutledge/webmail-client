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
  };

  config = lib.mkIf cfg.enable {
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
