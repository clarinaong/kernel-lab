#![cfg(target_arch = "wasm32")]

use kernellab_wasm::{validate_cpu_input, validate_memory_input};
use serde_json::{Value, json};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

fn cpu(input: &str) -> Value {
    shape(validate_cpu_input(js_sys::eval(input).unwrap().unchecked_into()).into())
}

fn memory(input: &str) -> Value {
    shape(validate_memory_input(js_sys::eval(input).unwrap().unchecked_into()).into())
}

fn shape(result: JsValue) -> Value {
    // Inspect actual JS objects through JSON, rather than deserializing back into
    // Rust types (which could hide undefined/null and enum representation errors).
    serde_json::from_str(
        &js_sys::JSON::stringify(&result)
            .unwrap()
            .as_string()
            .unwrap(),
    )
    .unwrap()
}

fn malformed(result: Value) {
    assert_eq!(result["status"], "malformed");
    assert_eq!(result.as_object().unwrap().len(), 2);
    assert_eq!(result["error"].as_object().unwrap().len(), 1);
    assert!(!result["error"]["message"].as_str().unwrap().is_empty());
}

#[wasm_bindgen_test]
fn valid_inputs_preserve_order_and_number_values() {
    for policy in ["fcfs", "sjf", "srtf"] {
        let input = format!(
            r#"({{processes:[{{id:'p',arrivalTime:0,cpuBurst:1}}],algorithm:{{type:'{policy}'}},contextSwitchOverhead:0}})"#
        );
        assert_eq!(
            cpu(&input),
            json!({"status":"valid","input":{
                "processes":[{"id":"p","arrivalTime":0,"cpuBurst":1}],
                "algorithm":{"type":policy},"contextSwitchOverhead":0
            }})
        );
    }
    assert_eq!(
        cpu("({processes:[],algorithm:{type:'roundRobin',timeQuantum:2},contextSwitchOverhead:0})")
            ["status"],
        "valid"
    );
    for policy in ["fifo", "lru", "optimal", "clock"] {
        assert_eq!(
            memory(&format!(
                "({{algorithm:{{type:'{policy}'}},frameCount:3,references:[2,0,2]}})"
            )),
            json!({"status":"valid","input":{"algorithm":{"type":policy},"frameCount":3,"references":[2,0,2]}})
        );
    }
}

#[wasm_bindgen_test]
fn semantic_failures_have_core_codes_and_field_paths() {
    assert_eq!(
        cpu(
            "({processes:[{id:' ',arrivalTime:0,cpuBurst:0}],algorithm:{type:'roundRobin',timeQuantum:0},contextSwitchOverhead:0})"
        ),
        json!({
            "status":"invalid","errors":[
                {"field":"/processes/0/id","code":"BlankIdentifier"},
                {"field":"/processes/0/cpuBurst","code":"MustBePositive"},
                {"field":"/algorithm/timeQuantum","code":"MustBePositive"}
            ]
        })
    );
    assert_eq!(
        memory("({algorithm:{type:'fifo'},frameCount:0,references:[]})"),
        json!({"status":"invalid","errors":[{"field":"/frameCount","code":"MustBePositive"}]})
    );
}

#[wasm_bindgen_test]
fn malformed_values_and_unsupported_policies_are_data() {
    for input in [
        "null",
        "undefined",
        "42",
        "({})",
        "({processes:[],algorithm:{type:'unknown'},contextSwitchOverhead:0})",
        "({processes:[],algorithm:{type:'fcfs',extra:1},contextSwitchOverhead:0})",
        "({processes:[],algorithm:{type:'fcfs'},contextSwitchOverhead:0,extra:1})",
        "({processes:[{id:'p',arrivalTime:0,cpuBurst:1,extra:1}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
    ] {
        malformed(cpu(input));
    }
    for input in [
        "null",
        "({})",
        "({algorithm:{type:'unknown'},frameCount:1,references:[]})",
        "({algorithm:{type:'fifo'},frameCount:1,references:['1']})",
        "({algorithm:{type:'fifo'},frameCount:1,references:[],extra:1})",
    ] {
        malformed(memory(input));
    }
}

#[wasm_bindgen_test]
fn safe_integer_boundaries_and_total_bursts() {
    let max = 9_007_199_254_740_991_u64;
    assert_eq!(
        memory(
            "({algorithm:{type:'fifo'},frameCount:9007199254740991,references:[0,9007199254740991]})"
        ),
        json!({"status":"valid","input":{"algorithm":{"type":"fifo"},"frameCount":max,"references":[0,max]}})
    );
    assert_eq!(
        cpu(
            "({processes:[{id:'p',arrivalTime:9007199254740991,cpuBurst:9007199254740991}],algorithm:{type:'roundRobin',timeQuantum:9007199254740991},contextSwitchOverhead:9007199254740991})"
        )["input"]["processes"][0]["cpuBurst"],
        max
    );
    for number in ["9007199254740992", "-1", "1.5", "NaN", "Infinity"] {
        malformed(memory(&format!(
            "({{algorithm:{{type:'fifo'}},frameCount:{number},references:[]}})"
        )));
        malformed(cpu(&format!(
            "({{processes:[],algorithm:{{type:'roundRobin',timeQuantum:{number}}},contextSwitchOverhead:0}})"
        )));
    }
    // BigInt is accepted by serde-wasm-bindgen, but still passes core range checks.
    assert_eq!(
        memory("({algorithm:{type:'fifo'},frameCount:1,references:[9007199254740992n]})"),
        json!({"status":"invalid","errors":[{"field":"/references/0","code":"ExceedsMaxSafeInteger"}]})
    );
    let result = cpu(
        "({processes:[{id:'a',arrivalTime:0,cpuBurst:9007199254740991},{id:'b',arrivalTime:0,cpuBurst:1}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
    );
    assert_eq!(
        result,
        json!({"status":"invalid","errors":[{"field":"/processes","code":"TotalBurstExceedsMaxSafeInteger"}]})
    );
}

#[wasm_bindgen_test]
fn optional_fields_normalize_to_explicit_null_or_number() {
    for optional in [
        "",
        ",priorityBoostInterval:null",
        ",priorityBoostInterval:undefined",
    ] {
        assert_eq!(
            cpu(&format!(
                "({{processes:[],algorithm:{{type:'mlfq',timeQuantums:[1,2]{optional}}},contextSwitchOverhead:0}})"
            )),
            json!({"status":"valid","input":{"processes":[],"algorithm":{"type":"mlfq","timeQuantums":[1,2],"priorityBoostInterval":null},"contextSwitchOverhead":0}})
        );
    }
    assert_eq!(
        cpu(
            "({processes:[],algorithm:{type:'mlfq',timeQuantums:[1],priorityBoostInterval:3},contextSwitchOverhead:0})"
        )["input"]["algorithm"]["priorityBoostInterval"],
        3
    );
}

fn execute(input: &str, options: &str) -> Value {
    shape(
        kernellab_wasm::execute_cpu(
            js_sys::eval(input).unwrap().unchecked_into(),
            js_sys::eval(options).unwrap().unchecked_into(),
        )
        .into(),
    )
}

#[wasm_bindgen_test]
fn execution_modes_preserve_numbers_metrics_and_explicit_trace_omission() {
    let input = "({processes:[{id:'p',arrivalTime:0,cpuBurst:3}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})";
    let trace = execute(input, "({outputMode:'trace'})");
    let summary = execute(input, "({outputMode:'summary'})");
    assert_eq!(trace["status"], "completed");
    assert_eq!(summary["status"], "completed");
    assert_eq!(trace["result"]["finalTime"], 3);
    assert_eq!(
        trace["result"]["trace"]["events"].as_array().unwrap().len(),
        3
    );
    assert!(summary["result"].as_object().unwrap().contains_key("trace"));
    assert_eq!(summary["result"]["trace"], Value::Null);
    assert_eq!(trace["result"]["metrics"], summary["result"]["metrics"]);
    assert_eq!(
        trace["result"]["aggregates"],
        summary["result"]["aggregates"]
    );
    assert_eq!(
        trace["result"]["metrics"],
        json!([{"processId":"p","completionTime":3,"turnaroundTime":3,"waitingTime":0,"responseTime":0}])
    );
}

#[wasm_bindgen_test]
fn execution_shape_validation_and_overflow_errors_are_data_in_both_modes() {
    for mode in ["trace", "summary"] {
        let options = format!("({{outputMode:'{mode}'}})");
        malformed(execute("null", &options));
        malformed(execute(
            "({processes:[],algorithm:{type:'unknown'},contextSwitchOverhead:0})",
            &options,
        ));
        malformed(execute(
            "({processes:[],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
            "({outputMode:'invalid'})",
        ));
        let invalid = execute(
            "({processes:[{id:'p',arrivalTime:0,cpuBurst:0}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
            &options,
        );
        assert_eq!(
            invalid,
            json!({"status":"failed","error":{"type":"invalidInput","errors":[{"field":"/processes/0/cpuBurst","code":"MustBePositive"}]}})
        );
        assert_eq!(
            execute(
                "({processes:[{id:'p',arrivalTime:9007199254740991,cpuBurst:1}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
                &options
            ),
            json!({"status":"failed","error":{"type":"timestampOverflow","processId":"p","start":9007199254740991_u64,"cpuBurst":1}})
        );
    }
}

#[wasm_bindgen_test]
fn execution_limits_apply_to_summary_and_trace() {
    for mode in ["trace", "summary"] {
        let result = execute(
            "({processes:[{id:'p',arrivalTime:0,cpuBurst:9007199254740991}],algorithm:{type:'roundRobin',timeQuantum:1},contextSwitchOverhead:0})",
            &format!("({{outputMode:'{mode}'}})"),
        );
        assert_eq!(
            result,
            json!({"status":"failed","error":{"type":"executionLimitExceeded"}})
        );
    }
}

#[wasm_bindgen_test]
fn inspection_serializes_initial_state_and_event_aligned_changes_as_numbers() {
    let run = execute(
        "({processes:[{id:'P1',arrivalTime:0,cpuBurst:5},{id:'P2',arrivalTime:1,cpuBurst:2}],algorithm:{type:'fcfs'},contextSwitchOverhead:0})",
        "({outputMode:'trace'})",
    );
    let trace = &run["result"]["trace"];
    let history = &trace["inspection"];
    assert_eq!(history["initial"]["cpu"], json!({"type":"idle"}));
    assert_eq!(history["initial"]["readyQueues"], json!([[]]));
    assert_eq!(
        history["initial"]["processes"][0],
        json!({"processIndex":0,"state":"notArrived","remainingTime":5,"queueLevel":null,"remainingBudget":null})
    );
    assert_eq!(
        history["changes"].as_array().unwrap().len(),
        trace["events"].as_array().unwrap().len()
    );
    assert_eq!(
        history["changes"][0]["readyQueueChanges"],
        json!([{"queueLevel":0,"start":0,"deleteCount":0,"insert":[0]}])
    );
    assert_eq!(
        history["changes"][1]["cpu"],
        json!({"type":"running","processIndex":0})
    );
    assert_eq!(history["changes"][2]["processes"][0]["remainingTime"], 4);
}

#[wasm_bindgen_test]
fn finite_trace_exhausts_added_inspection_budget_while_summary_needs_no_history() {
    let input = "({processes:[{id:'P',arrivalTime:0,cpuBurst:15000}],algorithm:{type:'roundRobin',timeQuantum:1},contextSwitchOverhead:0})";
    assert_eq!(
        execute(input, "({outputMode:'trace'})"),
        json!({"status":"failed","error":{"type":"executionLimitExceeded"}})
    );
    let summary = execute(input, "({outputMode:'summary'})");
    assert_eq!(summary["status"], "completed");
    assert_eq!(summary["result"]["finalTime"], 15000);
    assert!(summary["result"]["trace"].is_null());
}

fn execute_memory(input: &str, options: &str) -> Value {
    shape(
        kernellab_wasm::execute_memory(
            js_sys::eval(input).unwrap().unchecked_into(),
            js_sys::eval(options).unwrap().unchecked_into(),
        )
        .into(),
    )
}

#[wasm_bindgen_test]
fn memory_execution_policies_modes_and_safe_sparse_values() {
    for (policy, hits, faults, evictions) in [
        ("fifo", 2, 5, 2),
        ("lru", 1, 6, 3),
        ("optimal", 2, 5, 2),
        ("clock", 2, 5, 2),
    ] {
        let input =
            format!("({{algorithm:{{type:'{policy}'}},frameCount:3,references:[1,2,3,1,4,2,5]}})");
        let trace = execute_memory(&input, "({outputMode:'trace'})");
        let summary = execute_memory(&input, "({outputMode:'summary'})");
        assert_eq!(trace["status"], "completed");
        assert_eq!(summary["status"], "completed");
        assert_eq!(trace["result"]["events"].as_array().unwrap().len(), 7);
        assert!(
            summary["result"]
                .as_object()
                .unwrap()
                .contains_key("events")
        );
        assert!(summary["result"]["events"].is_null());
        assert_eq!(trace["result"]["metrics"], summary["result"]["metrics"]);
        assert_eq!(
            trace["result"]["finalFrames"],
            summary["result"]["finalFrames"]
        );
        assert_eq!(trace["result"]["clock"], summary["result"]["clock"]);
        assert_eq!(trace["result"]["metrics"]["hits"], hits);
        assert_eq!(trace["result"]["metrics"]["faults"], faults);
        assert_eq!(trace["result"]["metrics"]["evictions"], evictions);
        if policy == "clock" {
            assert_eq!(
                trace["result"]["clock"],
                json!({"hand":0,"referenceBits":[true,false,true]})
            );
            assert_eq!(
                trace["result"]["events"][4]["clock"]["clearedFrames"],
                json!([0, 1, 2])
            );
        } else {
            assert!(!trace["result"].as_object().unwrap().contains_key("clock"));
            assert!(
                !trace["result"]["events"][0]
                    .as_object()
                    .unwrap()
                    .contains_key("clock")
            );
        }
        let sparse = execute_memory(
            &format!(
                "({{algorithm:{{type:'{policy}'}},frameCount:9007199254740991,references:[0,9007199254740991,0]}})"
            ),
            "({outputMode:'trace'})",
        );
        assert_eq!(
            sparse["result"]["finalFrames"],
            json!([{"frameIndex":0,"page":0},{"frameIndex":1,"page":9007199254740991_u64}])
        );
        assert!(sparse["result"]["events"][0]["evictedPage"].is_null());
        let empty = execute_memory(
            &format!(
                "({{algorithm:{{type:'{policy}'}},frameCount:9007199254740991,references:[]}})"
            ),
            "({outputMode:'trace'})",
        );
        assert_eq!(empty["result"]["events"], json!([]));
        assert_eq!(empty["result"]["finalFrames"], json!([]));
    }
}

#[wasm_bindgen_test]
fn memory_execution_errors_and_policy_work_limits_are_structured() {
    for mode in ["trace", "summary"] {
        let options = format!("({{outputMode:'{mode}'}})");
        for input in [
            "null",
            "({algorithm:{type:'unknown'},frameCount:1,references:[]})",
            "({algorithm:{type:'fifo'},frameCount:1,references:['1']})",
        ] {
            malformed(execute_memory(input, &options));
        }
        malformed(execute_memory(
            "({algorithm:{type:'fifo'},frameCount:1,references:[]})",
            "({outputMode:'bad'})",
        ));
        assert_eq!(
            execute_memory(
                "({algorithm:{type:'fifo'},frameCount:0,references:[]})",
                &options
            ),
            json!({"status":"failed","error":{"type":"invalidInput","errors":[{"field":"/frameCount","code":"MustBePositive"}]}})
        );
        for input in [
            "({algorithm:{type:'fifo'},frameCount:1,references:Array(100001).fill(0)})",
            "({algorithm:{type:'optimal'},frameCount:1,references:Array(50001).fill(0)})",
            "({algorithm:{type:'clock'},frameCount:50000,references:Array.from({length:50001},(_,i)=>i)})",
        ] {
            assert_eq!(
                execute_memory(input, &options),
                json!({"status":"failed","error":{"type":"executionLimitExceeded"}})
            );
        }
        assert_eq!(
            execute_memory(
                "({algorithm:{type:'fifo'},frameCount:1,references:[0]})",
                &options
            )["status"],
            "completed"
        );
    }
}

#[wasm_bindgen_test]
fn sessions_are_bounded_disposable_and_match_one_shot() {
    let workload = js_sys::eval("({algorithm:{type:'optimal'},frameCount:3,references:Array.from({length:1000},(_,i)=>i%20)})").unwrap();
    let options = js_sys::eval("({outputMode:'summary'})").unwrap();
    let expected = shape(
        kernellab_wasm::execute_memory(
            workload.clone().unchecked_into(),
            options.clone().unchecked_into(),
        )
        .into(),
    );
    let mut session = kernellab_wasm::MemoryExecutionSession::new(
        workload.unchecked_into(),
        options.unchecked_into(),
    );
    let first = shape(session.advance(1).into());
    assert_eq!(first["result"], Value::Null);
    assert_eq!(first["progress"]["workUnits"], 1);
    let mut previous = 1;
    loop {
        let update = shape(session.advance(100000).into());
        let units = update["progress"]["workUnits"].as_u64().unwrap();
        assert!(units - previous <= 256);
        previous = units;
        if !update["result"].is_null() {
            assert_eq!(update["result"], expected);
            break;
        }
    }
    session.dispose();
    assert!(shape(session.advance(1).into())["result"].is_null());
}
