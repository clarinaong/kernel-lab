//! Native reference data for browser contract tests; never linked into the application.
use kernellab_core::{memory as m, scheduling as c, workloads as g};
use serde::Serialize;
use serde_json::{Value, json};

fn outcome<T: Serialize, E: Serialize>(result: Result<T, E>) -> Value {
    match result {
        Ok(result) => json!({"status":"completed","result":result}),
        Err(error) => json!({"status":"failed","error":error}),
    }
}
fn reference(kind: &str, input: Value, options: Value) -> Value {
    let expected = match kind {
        "cpu" => outcome(c::execute_cpu_with_limits(
            &serde_json::from_value(input.clone()).unwrap(),
            serde_json::from_value(options.clone()).unwrap(),
            c::CpuExecutionLimits {
                scheduling_steps: 100_000,
                trace_records: 100_000,
            },
        )),
        "memory" => outcome(m::execute_memory_with_limits(
            &serde_json::from_value(input.clone()).unwrap(),
            serde_json::from_value(options.clone()).unwrap(),
            m::MemoryExecutionLimits {
                processing_steps: 100_000,
                trace_records: 100_000,
            },
        )),
        "generateCpu" => outcome(g::generate_cpu(
            &serde_json::from_value(input.clone()).unwrap(),
        )),
        "generateCpuPreset" => outcome(g::generate_cpu_preset(
            &serde_json::from_value(input.clone()).unwrap(),
        )),
        "generateMemory" => outcome(g::generate_memory(
            &serde_json::from_value(input.clone()).unwrap(),
        )),
        "generateMemoryPattern" => outcome(g::generate_memory_pattern(
            &serde_json::from_value(input.clone()).unwrap(),
        )),
        "generateMemoryLocality" => outcome(g::generate_memory_locality(
            &serde_json::from_value(input.clone()).unwrap(),
        )),
        _ => panic!("unknown reference kind"),
    };
    json!({"kind":kind,"input":input,"options":options,"expected":expected})
}
#[test]
fn write_native_contract_reference() {
    let mut cases = Vec::new();
    for algorithm in [
        json!({"type":"fcfs"}),
        json!({"type":"sjf"}),
        json!({"type":"srtf"}),
        json!({"type":"roundRobin","timeQuantum":2}),
        json!({"type":"mlfq","timeQuantums":[2,4],"priorityBoostInterval":5}),
        json!({"type":"mlfq","timeQuantums":[1,3]}),
    ] {
        for mode in ["trace", "summary"] {
            for processes in [
                json!([{"id":"P1","arrivalTime":0,"cpuBurst":7},{"id":"P2","arrivalTime":0,"cpuBurst":2},{"id":"P3","arrivalTime":1,"cpuBurst":1},{"id":"P4","arrivalTime":4,"cpuBurst":3}]),
                json!([]),
            ] {
                cases.push(reference(
                    "cpu",
                    json!({"algorithm":algorithm,"processes":processes,"contextSwitchOverhead":1}),
                    json!({"outputMode":mode}),
                ));
            }
        }
    }
    for policy in ["fifo", "lru", "optimal", "clock"] {
        for mode in ["trace", "summary"] {
            for (frames, references) in [
                (3, vec![1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5, 0]),
                (
                    9_007_199_254_740_991_u64,
                    vec![0, 9_007_199_254_740_991_u64, 0],
                ),
                (1, vec![]),
            ] {
                cases.push(reference("memory", json!({"algorithm":{"type":policy},"frameCount":frames,"references":references}), json!({"outputMode":mode})));
            }
        }
    }
    for mode in ["trace", "summary"] {
        for (arrival, burst, overhead) in [
            (0, 0, 0),
            (9_007_199_254_740_990_u64, 1, 0),
            (9_007_199_254_740_991_u64, 1, 0),
        ] {
            cases.push(reference("cpu",json!({"algorithm":{"type":"fcfs"},"processes":[{"id":"safe","arrivalTime":arrival,"cpuBurst":burst}],"contextSwitchOverhead":overhead}),json!({"outputMode":mode})));
        }
        cases.push(reference("cpu",json!({"algorithm":{"type":"roundRobin","timeQuantum":0},"processes":[],"contextSwitchOverhead":0}),json!({"outputMode":mode})));
        cases.push(reference("cpu",json!({"algorithm":{"type":"mlfq","timeQuantums":[],"priorityBoostInterval":0},"processes":[],"contextSwitchOverhead":0}),json!({"outputMode":mode})));
        cases.push(reference(
            "memory",
            json!({"algorithm":{"type":"fifo"},"frameCount":0,"references":[]}),
            json!({"outputMode":mode}),
        ));
    }
    for seed in [0, 42, 9_007_199_254_740_991_u64] {
        cases.push(reference("generateCpu",json!({"seed":seed,"processCount":5,"maxArrivalTime":7,"minCpuBurst":1,"maxCpuBurst":10}),Value::Null));
        cases.push(reference(
            "generateMemory",
            json!({"seed":seed,"referenceCount":12,"pageCount":9}),
            Value::Null,
        ));
        cases.push(reference("generateMemoryLocality",json!({"seed":seed,"referenceCount":12,"pageCount":9,"workingSetSize":3,"phaseLength":4,"hotAccessPercentage":80}),Value::Null));
    }
    for preset in [
        "cpuBoundBatch",
        "mixedBurstLengths",
        "shortJobHeavy",
        "longJobHeavy",
        "burstyArrivals",
    ] {
        cases.push(reference(
            "generateCpuPreset",
            json!({"preset":preset,"seed":42,"processCount":7}),
            Value::Null,
        ));
    }
    for config in [
        json!({"type":"sequential","referenceCount":12,"pageCount":4,"startingPage":2}),
        json!({"type":"repeated","referenceCount":12,"pattern":[0,4,0]}),
    ] {
        cases.push(reference("generateMemoryPattern", config, Value::Null));
    }
    cases.push(reference(
        "generateMemory",
        json!({"seed":0,"referenceCount":0,"pageCount":0}),
        Value::Null,
    ));
    assert_eq!(cases.len(), 77);
    // Serialization itself is checked on native runs; browser runs additionally
    // request an ignored artifact and compare it to the compiled WASM boundary.
    let encoded = serde_json::to_vec_pretty(&cases).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&encoded).unwrap(),
        json!(cases)
    );
    if let Some(path) = std::env::var_os("KERNELLAB_CONTRACT_OUTPUT") {
        std::fs::write(path, encoded).unwrap();
    }
}
