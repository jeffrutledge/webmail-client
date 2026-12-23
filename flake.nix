{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    treefmt-nix = {
      url = "github:numtide/treefmt-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    git-hooks = {
      url = "github:cachix/git-hooks.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { self, nixpkgs, ... }@inputs:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      treefmtEval = inputs.treefmt-nix.lib.evalModule pkgs {
        programs.nixfmt.enable = true;
        programs.prettier.enable = true;
        settings.global.excludes = [
          "package-lock.json"
          "*/package-lock.json"
        ];
        projectRootFile = "flake.nix";
      };
      pre-commit-check = inputs.git-hooks.lib.${system}.run {
        src = ./.;
        hooks = {
          treefmt = {
            enable = true;
            package = treefmtEval.config.build.wrapper;
          };
        };
      };
    in
    {
      packages.${system}.default = pkgs.callPackage ./nix/package.nix { };
      homeManagerModules.default = import ./nix/hm-module.nix self;
      formatter.${system} = treefmtEval.config.build.wrapper;
      checks.${system} = {
        formatting = treefmtEval.config.build.check self;
        inherit pre-commit-check;
        npm-deps = pkgs.runCommand "npm-deps-hash-check" { } ''
          if ! cmp -s ${./package-lock.json} ${
            self.packages.${system}.default.npmDeps
          }/package-lock.json; then
            echo "npmDepsHash in nix/package.nix is stale: set it to lib.fakeHash, run" >&2
            echo "nix build .#default.npmDeps and copy the hash it reports." >&2
            exit 1
          fi
          touch $out
        '';
      };
      devShells.${system}.default = pkgs.mkShell {
        inherit (pre-commit-check) shellHook;
        packages = [
          pkgs.nodejs_22
        ];
      };
    };
}
