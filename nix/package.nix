{
  lib,
  buildNpmPackage,
  nodejs_22,
  makeWrapper,
}:
buildNpmPackage {
  pname = "webmail-client";
  version = "0-unstable";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../package-lock.json
      ../server/package.json
      ../server/tsconfig.json
      ../server/tsconfig.build.json
      ../server/src
      ../web/package.json
      ../web/tsconfig.json
      ../web/vite.config.ts
      ../web/index.html
      ../web/src
    ];
  };

  npmDepsHash = "sha256-aqE+4SleF0QeTEoB3CV0Ekw6Wzal6ecPbHazZsKfqw4=";
  nodejs = nodejs_22;
  nativeBuildInputs = [ makeWrapper ];

  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --no-save
    app=$out/lib/webmail-client
    mkdir -p $app/server $app/web
    cp -r package.json node_modules $app/
    cp -r server/package.json server/dist $app/server/
    cp -r web/dist $app/web/
    makeWrapper ${lib.getExe nodejs_22} $out/bin/webmail-client \
      --add-flags $app/server/dist/index.js
    runHook postInstall
  '';

  meta = {
    description = "Gmail web client with vim-style navigation";
    mainProgram = "webmail-client";
    platforms = lib.platforms.linux;
  };
}
