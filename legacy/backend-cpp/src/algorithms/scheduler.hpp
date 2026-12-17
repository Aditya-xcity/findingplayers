#pragma once

#include <string>
#include <vector>
#include <queue>
#include <algorithm>
#include "crow.h"

namespace os {

struct ScheduledTask {
    std::string id;
    std::string applicant_name;
    int arrival_time;
    int burst_time;
    int priority;
    int remaining_time;
    int completion_time = 0;
    int waiting_time = 0;
    int turnaround_time = 0;
    int aged_priority = 0;
};

struct ExecutionStep {
    int start_time;
    int end_time;
    std::string task_id;
    std::string task_name;
};

struct SchedulingResult {
    std::string algorithm;
    double avg_waiting_time = 0.0;
    double avg_turnaround_time = 0.0;
    double throughput = 0.0;
    int total_execution_time = 0;
    int starvation_preventions = 0;
    std::vector<ScheduledTask> completed_tasks;
    std::vector<ExecutionStep> gantt_chart;

    crow::json::wvalue to_json() const {
        crow::json::wvalue res;
        res["algorithm"] = algorithm;
        res["avg_waiting_time"] = avg_waiting_time;
        res["avg_turnaround_time"] = avg_turnaround_time;
        res["throughput"] = throughput;
        res["total_execution_time"] = total_execution_time;
        res["starvation_preventions"] = starvation_preventions;

        crow::json::wvalue::list tasks_json;
        for (const auto& t : completed_tasks) {
            crow::json::wvalue item;
            item["id"] = t.id;
            item["applicant_name"] = t.applicant_name;
            item["arrival_time"] = t.arrival_time;
            item["burst_time"] = t.burst_time;
            item["priority"] = t.priority;
            item["aged_priority"] = t.aged_priority;
            item["completion_time"] = t.completion_time;
            item["waiting_time"] = t.waiting_time;
            item["turnaround_time"] = t.turnaround_time;
            tasks_json.push_back(std::move(item));
        }
        res["tasks"] = std::move(tasks_json);

        crow::json::wvalue::list chart_json;
        for (const auto& step : gantt_chart) {
            crow::json::wvalue item;
            item["start_time"] = step.start_time;
            item["end_time"] = step.end_time;
            item["task_id"] = step.task_id;
            item["task_name"] = step.task_name;
            chart_json.push_back(std::move(item));
        }
        res["gantt_chart"] = std::move(chart_json);

        return res;
    }
};

class ApplicationScheduler {
public:
    static SchedulingResult run_fcfs(std::vector<ScheduledTask> tasks) {
        SchedulingResult result;
        result.algorithm = "First-Come, First-Served (FCFS)";
        if (tasks.empty()) return result;

        std::sort(tasks.begin(), tasks.end(), [](const ScheduledTask& a, const ScheduledTask& b) {
            return a.arrival_time < b.arrival_time;
        });

        int current_time = 0;
        double total_waiting = 0;
        double total_turnaround = 0;

        for (auto& t : tasks) {
            if (current_time < t.arrival_time) {
                current_time = t.arrival_time;
            }
            int start = current_time;
            t.waiting_time = current_time - t.arrival_time;
            current_time += t.burst_time;
            t.completion_time = current_time;
            t.turnaround_time = t.completion_time - t.arrival_time;
            t.aged_priority = t.priority;

            total_waiting += t.waiting_time;
            total_turnaround += t.turnaround_time;

            result.gantt_chart.push_back({start, current_time, t.id, t.applicant_name});
            result.completed_tasks.push_back(t);
        }

        result.total_execution_time = current_time;
        result.avg_waiting_time = total_waiting / tasks.size();
        result.avg_turnaround_time = total_turnaround / tasks.size();
        result.throughput = current_time > 0 ? (double)tasks.size() / current_time : 0;

        return result;
    }

    static SchedulingResult run_priority(std::vector<ScheduledTask> tasks, bool enable_aging = true, int aging_interval = 2) {
        SchedulingResult result;
        result.algorithm = enable_aging ? "Priority Scheduling with Aging (Starvation Prevention)" : "Non-Preemptive Priority Scheduling";
        if (tasks.empty()) return result;

        int n = static_cast<int>(tasks.size());
        for (auto& t : tasks) {
            t.remaining_time = t.burst_time;
            t.aged_priority = t.priority;
        }

        std::vector<bool> completed(n, false);
        int completed_count = 0;
        int current_time = 0;
        double total_waiting = 0;
        double total_turnaround = 0;
        int starvation_preventions = 0;

        while (completed_count < n) {
            int best_idx = -1;
            int highest_prio = -1e9;

            for (int i = 0; i < n; i++) {
                if (!completed[i] && tasks[i].arrival_time <= current_time) {
                    if (tasks[i].aged_priority > highest_prio) {
                        highest_prio = tasks[i].aged_priority;
                        best_idx = i;
                    }
                }
            }

            if (best_idx == -1) {
                int next_arrival = 1e9;
                for (int i = 0; i < n; i++) {
                    if (!completed[i] && tasks[i].arrival_time > current_time) {
                        next_arrival = std::min(next_arrival, tasks[i].arrival_time);
                    }
                }
                current_time = next_arrival;
                continue;
            }

            auto& curr = tasks[best_idx];
            int start = current_time;
            curr.waiting_time = current_time - curr.arrival_time;
            current_time += curr.burst_time;
            curr.completion_time = current_time;
            curr.turnaround_time = curr.completion_time - curr.arrival_time;
            completed[best_idx] = true;
            completed_count++;

            total_waiting += curr.waiting_time;
            total_turnaround += curr.turnaround_time;
            result.gantt_chart.push_back({start, current_time, curr.id, curr.applicant_name});
            result.completed_tasks.push_back(curr);

            if (enable_aging) {
                for (int i = 0; i < n; i++) {
                    if (!completed[i] && tasks[i].arrival_time <= current_time) {
                        int waited = current_time - tasks[i].arrival_time;
                        int bonus = (waited / aging_interval);
                        if (bonus > 0 && tasks[i].aged_priority < tasks[i].priority + bonus) {
                            tasks[i].aged_priority = tasks[i].priority + bonus;
                            starvation_preventions++;
                        }
                    }
                }
            }
        }

        result.total_execution_time = current_time;
        result.avg_waiting_time = total_waiting / n;
        result.avg_turnaround_time = total_turnaround / n;
        result.throughput = current_time > 0 ? (double)n / current_time : 0;
        result.starvation_preventions = starvation_preventions;

        return result;
    }

    static SchedulingResult run_round_robin(std::vector<ScheduledTask> tasks, int time_quantum = 2) {
        SchedulingResult result;
        result.algorithm = "Round Robin (RR, Quantum = " + std::to_string(time_quantum) + ")";
        if (tasks.empty()) return result;

        int n = static_cast<int>(tasks.size());
        for (auto& t : tasks) {
            t.remaining_time = t.burst_time;
            t.aged_priority = t.priority;
        }

        std::sort(tasks.begin(), tasks.end(), [](const ScheduledTask& a, const ScheduledTask& b) {
            return a.arrival_time < b.arrival_time;
        });

        std::queue<int> ready_queue;
        std::vector<bool> in_queue(n, false);
        int current_time = 0;
        int completed_count = 0;

        auto push_arrived = [&](int time) {
            for (int i = 0; i < n; i++) {
                if (!in_queue[i] && tasks[i].remaining_time > 0 && tasks[i].arrival_time <= time) {
                    ready_queue.push(i);
                    in_queue[i] = true;
                }
            }
        };

        push_arrived(current_time);
        if (ready_queue.empty()) {
            current_time = tasks[0].arrival_time;
            push_arrived(current_time);
        }

        while (completed_count < n) {
            if (ready_queue.empty()) {
                int next_arr = 1e9;
                for (int i = 0; i < n; i++) {
                    if (tasks[i].remaining_time > 0) {
                        next_arr = std::min(next_arr, tasks[i].arrival_time);
                    }
                }
                current_time = next_arr;
                push_arrived(current_time);
                continue;
            }

            int idx = ready_queue.front();
            ready_queue.pop();

            int slice = std::min(time_quantum, tasks[idx].remaining_time);
            int start = current_time;
            current_time += slice;
            tasks[idx].remaining_time -= slice;

            result.gantt_chart.push_back({start, current_time, tasks[idx].id, tasks[idx].applicant_name});

            push_arrived(current_time);

            if (tasks[idx].remaining_time == 0) {
                tasks[idx].completion_time = current_time;
                tasks[idx].turnaround_time = tasks[idx].completion_time - tasks[idx].arrival_time;
                tasks[idx].waiting_time = tasks[idx].turnaround_time - tasks[idx].burst_time;
                completed_count++;
                result.completed_tasks.push_back(tasks[idx]);
            } else {
                ready_queue.push(idx);
            }
        }

        double total_waiting = 0;
        double total_turnaround = 0;
        for (const auto& t : result.completed_tasks) {
            total_waiting += t.waiting_time;
            total_turnaround += t.turnaround_time;
        }

        result.total_execution_time = current_time;
        result.avg_waiting_time = total_waiting / n;
        result.avg_turnaround_time = total_turnaround / n;
        result.throughput = current_time > 0 ? (double)n / current_time : 0;

        return result;
    }
};

}
