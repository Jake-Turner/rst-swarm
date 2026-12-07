# swarm-harness

An experimental multi-agent harness on the pi SDK. The design is in `docs/design.md`; the research is in `research/`.

    npm run build:pi   # clone and build pi at the pinned tag (see PI_PIN) into vendor/pi
    npm install
    npm run check      # Layer A: pi semantics checks on the faux provider (no network, no spend)
    npm run typecheck
