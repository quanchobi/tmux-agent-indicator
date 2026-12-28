{
  description = "tmux plugin showing AI agent state in pane borders, window titles and the status bar";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      version = "unstable-${self.shortRev or self.dirtyShortRev or "dirty"}";
      forAllSystems = nixpkgs.lib.genAttrs [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
    in
    {
      packages = forAllSystems (system: {
        default = nixpkgs.legacyPackages.${system}.callPackage ./nix/package.nix { inherit version; };
      });

      homeModules.default = import ./nix/hm-module.nix { inherit version; };

      checks = forAllSystems (system: {
        package = self.packages.${system}.default;
        hm-module = import ./nix/checks.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          hmModule = self.homeModules.default;
        };
        # Also part of tests/run-all.sh, but there it needs a node that runs
        # TypeScript, which distributions may disable.
        pi-extension =
          let
            pkgs = nixpkgs.legacyPackages.${system};
            plugin = self.packages.${system}.default;
          in
          pkgs.runCommand "tmux-agent-indicator-pi-extension-check"
            {
              nativeBuildInputs = [ pkgs.nodejs-slim ];
              PI_EXTENSION = "${plugin}/share/tmux-plugins/agent-indicator/plugins/pi-tmux-agent-indicator.ts";
            }
            ''
              node ${./tests/lib/pi-extension.mjs}
              touch "$out"
            '';
      });
    };
}
