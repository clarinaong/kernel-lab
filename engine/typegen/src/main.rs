//! Generates TypeScript declarations directly from the core's Rust definitions.

#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::error::Error;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use kernellab_core::{memory, scheduling, workloads};
use ts_rs::{Config, TS};

fn declarations() -> String {
    // Inputs retain their existing JavaScript-safe-integer validation in the core.
    let config = Config::new().with_large_int("number");
    let mut output = String::from("// Generated file; do not edit manually.\n\n");
    fn append<T: TS>(output: &mut String, config: &Config) {
        if let Some(docs) = T::docs() {
            output.push_str(&docs);
            output.push('\n');
        }
        output.push_str("export ");
        output.push_str(&T::decl(config));
        output.push_str("\n\n");
    }
    append::<kernellab_core::session::ExecutionProgress>(&mut output, &config);
    append::<kernellab_core::session::ExecutionPhase>(&mut output, &config);
    append::<kernellab_wasm::SessionUpdate<kernellab_wasm::CpuRunResult>>(&mut output, &config);
    append::<scheduling::ProcessInput>(&mut output, &config);
    append::<scheduling::Algorithm>(&mut output, &config);
    append::<scheduling::CpuWorkload>(&mut output, &config);
    append::<scheduling::ValidationCode>(&mut output, &config);
    append::<scheduling::ValidationError>(&mut output, &config);
    append::<scheduling::CpuEvent>(&mut output, &config);
    append::<scheduling::CpuInterval>(&mut output, &config);
    append::<scheduling::ProcessMetrics>(&mut output, &config);
    append::<scheduling::LatencyMetrics>(&mut output, &config);
    append::<scheduling::AggregateMetrics>(&mut output, &config);
    append::<scheduling::CpuRun>(&mut output, &config);
    append::<scheduling::CpuOutputMode>(&mut output, &config);
    append::<scheduling::CpuExecutionOptions>(&mut output, &config);
    append::<scheduling::CpuProcessStatus>(&mut output, &config);
    append::<scheduling::CpuStatus>(&mut output, &config);
    append::<scheduling::CpuProcessState>(&mut output, &config);
    append::<scheduling::CpuState>(&mut output, &config);
    append::<scheduling::CpuQueueChange>(&mut output, &config);
    append::<scheduling::CpuStateChange>(&mut output, &config);
    append::<scheduling::CpuInspection>(&mut output, &config);
    append::<scheduling::CpuTrace>(&mut output, &config);
    append::<scheduling::CpuExecutionResult>(&mut output, &config);
    append::<scheduling::ExecutionError>(&mut output, &config);
    append::<workloads::CpuGenerationConfig>(&mut output, &config);
    append::<workloads::GeneratedCpuWorkload>(&mut output, &config);
    append::<workloads::CpuGenerationValidationCode>(&mut output, &config);
    append::<workloads::CpuGenerationValidationError>(&mut output, &config);
    append::<workloads::CpuGenerationError>(&mut output, &config);
    append::<workloads::CpuPreset>(&mut output, &config);
    append::<workloads::CpuPresetConfig>(&mut output, &config);
    append::<workloads::GeneratedCpuPreset>(&mut output, &config);
    append::<workloads::MemoryLocalityConfig>(&mut output, &config);
    append::<workloads::MemoryLocalityPattern>(&mut output, &config);
    append::<workloads::GeneratedMemoryLocality>(&mut output, &config);
    append::<workloads::MemoryPatternConfig>(&mut output, &config);
    append::<workloads::GeneratedMemoryPattern>(&mut output, &config);
    append::<workloads::MemoryGenerationConfig>(&mut output, &config);
    append::<workloads::GeneratedMemoryWorkload>(&mut output, &config);
    append::<workloads::MemoryGenerationValidationCode>(&mut output, &config);
    append::<workloads::MemoryGenerationValidationError>(&mut output, &config);
    append::<workloads::MemoryGenerationError>(&mut output, &config);
    append::<memory::Algorithm>(&mut output, &config);
    append::<memory::MemoryWorkload>(&mut output, &config);
    append::<memory::ValidationCode>(&mut output, &config);
    append::<memory::ValidationError>(&mut output, &config);
    append::<memory::ReferenceOutcome>(&mut output, &config);
    append::<memory::ClockEvent>(&mut output, &config);
    append::<memory::ClockState>(&mut output, &config);
    append::<memory::MemoryEvent>(&mut output, &config);
    append::<memory::OccupiedFrame>(&mut output, &config);
    append::<memory::MemoryMetrics>(&mut output, &config);
    append::<memory::MemoryRun>(&mut output, &config);
    append::<memory::MemoryExecutionOptions>(&mut output, &config);
    append::<memory::MemoryExecutionResult>(&mut output, &config);
    append::<memory::ExecutionError>(&mut output, &config);
    append::<kernellab_wasm::ValidationResult<scheduling::CpuWorkload, scheduling::ValidationError>>(
        &mut output,
        &config,
    );
    append::<kernellab_wasm::CpuRunResult>(&mut output, &config);
    append::<kernellab_wasm::MemoryRunResult>(&mut output, &config);
    append::<
        kernellab_wasm::GenerationResult<
            workloads::GeneratedCpuWorkload,
            workloads::CpuGenerationError,
        >,
    >(&mut output, &config);
    append::<kernellab_wasm::MalformedInput>(&mut output, &config);
    output
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_owned()
        + "\n"
}

fn generate(directory: &Path) -> io::Result<()> {
    fs::create_dir_all(directory)?;
    fs::write(directory.join("inputs.ts"), declarations())
}

fn files(directory: &Path) -> io::Result<BTreeMap<PathBuf, Vec<u8>>> {
    fn visit(
        root: &Path,
        directory: &Path,
        output: &mut BTreeMap<PathBuf, Vec<u8>>,
    ) -> io::Result<()> {
        for entry in fs::read_dir(directory)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                visit(root, &entry.path(), output)?;
            } else if kind.is_file() {
                output.insert(
                    entry.path().strip_prefix(root).unwrap().to_owned(),
                    fs::read(entry.path())?,
                );
            } else {
                return Err(io::Error::other(
                    "Generated output must contain only regular files.",
                ));
            }
        }
        Ok(())
    }
    let mut output = BTreeMap::new();
    if directory.exists() {
        visit(directory, directory, &mut output)?;
    }
    Ok(output)
}

fn compare(expected: &Path, actual: &Path) -> io::Result<()> {
    let expected = files(expected)?;
    let actual = files(actual)?;
    let mut differences = Vec::new();
    for (path, content) in &expected {
        match actual.get(path) {
            None => differences.push(format!("Missing: {}", path.display())),
            Some(existing) if existing != content => {
                differences.push(format!("Changed: {}", path.display()))
            }
            _ => {}
        }
    }
    for path in actual.keys().filter(|path| !expected.contains_key(*path)) {
        differences.push(format!("Obsolete: {}", path.display()));
    }
    if differences.is_empty() {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "{}\nRun npm run types:generate and remove obsolete generated files.",
            differences.join("\n")
        )))
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web/src/types/generated");
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    match arguments.as_slice() {
        [mode] if mode == "generate" => {
            generate(&directory)?;
            println!("Generated TypeScript input and validation declarations.");
        }
        [mode] if mode == "check" => {
            let temporary = tempfile::Builder::new()
                .prefix("kernellab-typegen-")
                .tempdir()?;
            generate(temporary.path())?;
            let result = compare(temporary.path(), &directory);
            temporary.close()?;
            result?;
            println!("Generated declarations are up to date.");
        }
        _ => return Err("Usage: kernellab-typegen <generate|check>".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn comparison_detects_changed_missing_and_obsolete_files() {
        let expected = tempfile::tempdir().unwrap();
        let actual = tempfile::tempdir().unwrap();
        generate(expected.path()).unwrap();
        assert!(
            compare(expected.path(), actual.path())
                .unwrap_err()
                .to_string()
                .contains("Missing: inputs.ts")
        );
        generate(actual.path()).unwrap();
        assert!(compare(expected.path(), actual.path()).is_ok());
        fs::write(actual.path().join("inputs.ts"), "changed").unwrap();
        assert!(
            compare(expected.path(), actual.path())
                .unwrap_err()
                .to_string()
                .contains("Changed: inputs.ts")
        );
        generate(actual.path()).unwrap();
        fs::create_dir(actual.path().join("old")).unwrap();
        fs::write(actual.path().join("old/obsolete.ts"), "obsolete").unwrap();
        assert!(
            compare(expected.path(), actual.path())
                .unwrap_err()
                .to_string()
                .contains("Obsolete:")
        );
    }

    #[test]
    fn declarations_match_serialized_policy_tags_and_optional_fields() {
        let config = Config::new().with_large_int("number");
        let scheduling = scheduling::Algorithm::decl(&config);
        for policy in [
            scheduling::Algorithm::Fcfs {},
            scheduling::Algorithm::Sjf {},
            scheduling::Algorithm::Srtf {},
            scheduling::Algorithm::RoundRobin { time_quantum: 3 },
            scheduling::Algorithm::Mlfq {
                time_quantums: vec![2, 4],
                priority_boost_interval: None,
            },
        ] {
            let serialized = serde_json::to_value(policy).unwrap();
            assert!(scheduling.contains(&format!("\"type\": {}", serialized["type"])));
            for field in serialized
                .as_object()
                .unwrap()
                .keys()
                .filter(|field| *field != "type")
            {
                assert!(scheduling.contains(field));
            }
        }
        assert!(scheduling.contains("timeQuantum: number"));
        assert!(scheduling.contains("timeQuantums: Array<number>"));
        assert!(scheduling.contains("priorityBoostInterval?: number | null"));
        let no_boost: scheduling::Algorithm =
            serde_json::from_value(json!({"type":"mlfq","timeQuantums":[1]})).unwrap();
        assert_eq!(
            serde_json::to_value(no_boost).unwrap()["priorityBoostInterval"],
            json!(null)
        );
        let memory = memory::Algorithm::decl(&config);
        for policy in [
            memory::Algorithm::Fifo {},
            memory::Algorithm::Lru {},
            memory::Algorithm::Optimal {},
            memory::Algorithm::Clock {},
        ] {
            let serialized = serde_json::to_value(policy).unwrap();
            assert!(memory.contains(&format!("\"type\": {}", serialized["type"])));
        }
        let output = declarations();
        assert!(!output.contains("bigint"));
        assert!(output.contains("arrivalTime: number"));
        assert!(output.contains("cpuBurst: number"));
        assert!(output.contains("frameCount: number"));
        assert!(output.contains("references: Array<number>"));
        assert!(output.contains("code: SchedulingValidationCode"));
        assert!(output.contains("code: MemoryValidationCode"));
        for name in [
            "ReferenceOutcome",
            "MemoryEvent",
            "OccupiedFrame",
            "MemoryMetrics",
            "MemoryRun",
            "MemoryExecutionError",
        ] {
            assert!(output.contains(&format!("export type {name}")));
        }
        for field in [
            "referenceIndex: number",
            "frameIndex: number",
            "evictedPage: number | null",
            "processedReferences: number",
            "hitRate: number",
            "faultRate: number",
            "finalFrames: Array<OccupiedFrame>",
        ] {
            assert!(output.contains(field));
        }
        for name in [
            "CpuGenerationConfig",
            "GeneratedCpuWorkload",
            "CpuGenerationValidationCode",
            "CpuGenerationValidationError",
            "CpuGenerationError",
            "CpuPreset",
            "CpuPresetConfig",
            "GeneratedCpuPreset",
        ] {
            assert!(output.contains(&format!("export type {name}")));
        }
        for field in [
            "seed: number",
            "processCount: number",
            "maxArrivalTime: number",
            "minCpuBurst: number",
            "maxCpuBurst: number",
            "generatorVersion: string",
            "config: CpuGenerationConfig",
            "config: CpuPresetConfig",
            "preset: CpuPreset",
            "presetVersion: string",
            "processes: Array<ProcessInput>",
        ] {
            assert!(output.contains(field));
        }
        for preset in [
            workloads::CpuPreset::CpuBoundBatch,
            workloads::CpuPreset::MixedBurstLengths,
            workloads::CpuPreset::ShortJobHeavy,
            workloads::CpuPreset::LongJobHeavy,
            workloads::CpuPreset::BurstyArrivals,
        ] {
            let tag = serde_json::to_string(&preset).unwrap();
            assert!(workloads::CpuPreset::decl(&config).contains(&tag));
        }
        assert!(output.contains("code: CpuGenerationValidationCode"));
        assert!(output.contains("\"type\": \"invalidConfiguration\""));
        assert!(output.contains("\"type\": \"invalidProcesses\""));
        assert!(output.contains("export type ProcessMetrics"));
        assert!(output.contains("export type AggregateMetrics"));
        assert!(output.contains("export type CpuOutputMode = \"trace\" | \"summary\";"));
        assert!(output.contains("outputMode: CpuOutputMode"));
        assert!(output.contains("trace: CpuTrace | null"));
        assert!(output.contains("export type CpuExecutionResult"));
        assert!(output.contains("\"type\": \"preemption\""));
        assert!(output.contains("remainingTime: number"));
        assert!(output.contains("\"type\": \"quantumExpiration\""));
        for tag in ["contextSwitchStart", "contextSwitchEnd", "contextSwitch"] {
            assert!(output.contains(&format!("\"type\": \"{tag}\"")));
        }
        assert!(output.contains("fromProcessId: string"));
        assert!(output.contains("contextSwitchTime: number"));
        assert!(output.contains("contextSwitchCount: number"));
        for tag in [
            "queueDispatch",
            "queueLevelChange",
            "priorityPreemption",
            "priorityBoost",
        ] {
            assert!(output.contains(&format!("\"type\": \"{tag}\"")));
        }
        assert!(output.contains("queueOrder: Array<string>"));
        assert!(output.contains("queueLevel: number"));
        assert!(output.contains("remainingBudget: number"));
        assert!(output.contains("fromQueue: number"));
        assert!(output.contains("toQueue: number"));
        assert!(output.contains("\"type\": \"unsupportedPriorityBoost\""));
        assert!(output.contains("aggregates: AggregateMetrics"));
        assert!(output.contains("mean: number | null"));
        assert!(output.contains("p50: number | null"));
        assert!(output.contains("p95: number | null"));
        assert!(output.contains("metrics: Array<ProcessMetrics>"));
        for field in [
            "completionTime",
            "turnaroundTime",
            "waitingTime",
            "responseTime",
        ] {
            assert!(output.contains(&format!("{field}: number")));
        }
        assert!(output.contains("\"type\": \"inconsistentProcessState\""));
    }
}
