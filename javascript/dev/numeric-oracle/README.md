# Numeric Oracle

Local-only JDK-21 fixture producer for numeric evidence.

## Scope

This helper generates `test/vectors/java-numeric-v1.json` — bit-level evidence
binding JavaScript numeric helpers to Java's JLS §5.1.3 narrowing semantics.

It does **not**:
- Load OTP or any routing library
- Create or read GTFS data
- Inspect the shared corpus
- Write outside `javascript/test/vectors/`

## Usage

Requires JDK 21+. Run from the `javascript/` directory:

```sh
java dev/numeric-oracle/NumericOracle.java
```

The output is written atomically to `test/vectors/java-numeric-v1.json`.

## Regeneration policy

The committed fixture is the normative evidence. Regeneration is opt-in and
requires an explicit developer action. Normal tests consume the committed
vectors and require no Java runtime.
