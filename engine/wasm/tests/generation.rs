#![cfg(target_arch = "wasm32")]

use kernellab_core::workloads::*;
use kernellab_wasm as boundary;
use serde_json::{Value, json};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

fn input(value: &Value) -> boundary::UnknownInput {
    js_sys::JSON::parse(&value.to_string())
        .unwrap()
        .unchecked_into()
}
fn shape(result: JsValue) -> Value {
    serde_json::from_str(
        &js_sys::JSON::stringify(&result)
            .unwrap()
            .as_string()
            .unwrap(),
    )
    .unwrap()
}

#[wasm_bindgen_test]
fn cpu_uniform_matches_core_and_existing_golden_in_generation_order() {
    let config = CpuGenerationConfig {
        seed: 42,
        process_count: 6,
        max_arrival_time: 20,
        min_cpu_burst: 1,
        max_cpu_burst: 9,
    };
    let request = serde_json::to_value(&config).unwrap();
    let first = shape(boundary::generate_cpu(input(&request)).into());
    assert_eq!(first, shape(boundary::generate_cpu(input(&request)).into()));
    assert_eq!(
        first,
        json!({ "status": "completed", "result": generate_cpu(&config).unwrap() })
    );
    assert_eq!(first["result"]["generatorVersion"], "cpu-chacha8-v1");
    let pairs: Vec<_> = first["result"]["processes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["arrivalTime"].as_u64().unwrap(),
                p["cpuBurst"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        pairs,
        vec![(11, 7), (20, 7), (0, 1), (11, 1), (10, 4), (4, 9)]
    );
}

#[wasm_bindgen_test]
fn every_cpu_preset_preserves_core_metadata_and_empty_outputs() {
    for preset in [
        CpuPreset::CpuBoundBatch,
        CpuPreset::MixedBurstLengths,
        CpuPreset::ShortJobHeavy,
        CpuPreset::LongJobHeavy,
        CpuPreset::BurstyArrivals,
    ] {
        for process_count in [0, 7] {
            let config = CpuPresetConfig {
                preset,
                seed: 42,
                process_count,
            };
            let request = serde_json::to_value(&config).unwrap();
            let result = shape(boundary::generate_cpu_preset(input(&request)).into());
            assert_eq!(
                result,
                json!({ "status": "completed", "result": generate_cpu_preset(&config).unwrap() })
            );
            assert_eq!(result["result"]["presetVersion"], "cpu-presets-v1");
            assert_eq!(
                result["result"]["processes"].as_array().unwrap().len(),
                process_count as usize
            );
        }
    }
}

#[wasm_bindgen_test]
fn memory_patterns_and_locality_match_core_and_golden_cases() {
    let uniform = MemoryGenerationConfig {
        seed: 42,
        reference_count: 12,
        page_count: 20,
    };
    let result =
        shape(boundary::generate_memory(input(&serde_json::to_value(&uniform).unwrap())).into());
    assert_eq!(
        result,
        json!({ "status": "completed", "result": generate_memory(&uniform).unwrap() })
    );
    for config in [
        MemoryPatternConfig::Sequential {
            reference_count: 7,
            page_count: 3,
            starting_page: 2,
        },
        MemoryPatternConfig::Repeated {
            reference_count: 7,
            pattern: vec![4, 0, 4],
        },
        MemoryPatternConfig::Repeated {
            reference_count: 0,
            pattern: vec![4],
        },
    ] {
        let result = shape(
            boundary::generate_memory_pattern(input(&serde_json::to_value(&config).unwrap()))
                .into(),
        );
        assert_eq!(
            result,
            json!({ "status": "completed", "result": generate_memory_pattern(&config).unwrap() })
        );
    }
    let config = MemoryLocalityConfig {
        seed: 42,
        reference_count: 12,
        page_count: 20,
        working_set_size: 4,
        phase_length: 5,
        hot_access_percentage: 80,
    };
    let result = shape(
        boundary::generate_memory_locality(input(&serde_json::to_value(&config).unwrap())).into(),
    );
    assert_eq!(
        result,
        json!({ "status": "completed", "result": generate_memory_locality(&config).unwrap() })
    );
    assert_eq!(
        result["result"]["references"],
        json!([2, 18, 19, 17, 6, 15, 15, 15, 12, 9, 5, 4])
    );
    assert_eq!(result["result"]["pattern"], "localityHeavy");
}

#[wasm_bindgen_test]
fn errors_are_atomic_and_limits_precede_output_allocation() {
    let cpu = shape(
        boundary::generate_cpu_preset(input(
            &json!({ "preset": "mixedBurstLengths", "seed": 0, "processCount": 10001 }),
        ))
        .into(),
    );
    assert_eq!(
        cpu,
        json!({ "status": "failed", "error": { "type": "invalidConfiguration", "errors": [{ "field": "/processCount", "code": "ExceedsProcessLimit" }] } })
    );
    let memory = shape(
        boundary::generate_memory(input(
            &json!({ "seed": 0, "referenceCount": 100001, "pageCount": 1 }),
        ))
        .into(),
    );
    assert_eq!(
        memory["error"]["errors"][0]["code"],
        "ExceedsReferenceLimit"
    );
    assert!(memory.get("result").is_none());
    let oversized: boundary::UnknownInput =
        js_sys::eval("({type:'repeated', referenceCount:0, pattern:new Array(100001)})")
            .unwrap()
            .unchecked_into();
    let result = shape(boundary::generate_memory_pattern(oversized).into());
    assert_eq!(result["error"]["errors"][0]["code"], "ExceedsPatternLimit");
    for bad in [
        json!({}),
        json!({ "seed": -1, "processCount": 1, "preset": "mixedBurstLengths" }),
        json!({ "seed": 42, "processCount": 1, "preset": "ioBound" }),
        json!({ "seed": 42, "processCount": 1, "preset": "mixedBurstLengths", "extra": 1 }),
    ] {
        let result = shape(boundary::generate_cpu_preset(input(&bad)).into());
        assert_eq!(result["status"], "malformed");
        assert!(result.get("result").is_none());
    }
    let result = shape(boundary::generate_memory_locality(input(&json!({ "seed": 42, "referenceCount": 0, "pageCount": 2, "workingSetSize": 3, "phaseLength": 0, "hotAccessPercentage": 101 }))).into());
    assert_eq!(result["status"], "failed");
    assert_eq!(result["error"]["errors"].as_array().unwrap().len(), 3);
}
