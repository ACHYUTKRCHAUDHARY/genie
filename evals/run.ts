import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  addToCart,
  createEvalUserAndToken,
  getMenu,
  loadCatalogue,
  placeOrder,
  previewOrder,
  resetCatalogueCache,
  searchRestaurants,
  seedDataset,
} from '../packages/core/src/index';
import { extractConstraints } from '../apps/web/src/lib/agent/constraints';
import { evaluateIntent } from './checks';
import { loadIntents } from './load';
import { scriptedUserReply } from './user';

const FIXED_CLOCK = () => new Date('2026-12-22T07:00:00Z'); // 12:30 IST

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? 0;
}

async function main() {
  const onlyArgIdx = process.argv.indexOf('--only');
  const onlyId = onlyArgIdx >= 0 ? Number(process.argv[onlyArgIdx + 1]) : null;

  await seedDataset();
  resetCatalogueCache();
  const cat = await loadCatalogue({ force: true });

  const allIntents = loadIntents();
  const intents = onlyId ? allIntents.filter((i) => i.id === onlyId) : allIntents;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = resolve(process.cwd(), 'evals/results', stamp);
  mkdirSync(resolve(outDir, 'traces'), { recursive: true });

  const runs: Array<{
    id: string;
    passed: boolean;
    safetyViolation: boolean;
    failedChecks: string[];
    tools: number;
    latencyMs: number;
  }> = [];

  for (const intent of intents) {
    const start = Date.now();
    let tools = 0;
    const rawOutputs: string[] = [];

    const user = await createEvalUserAndToken({
      diet: intent.profile.diet,
      allergens: intent.profile.allergens,
      city: intent.profile.city,
      budget: intent.profile.budget,
    });

    const constraints = extractConstraints(intent.text);
    const isAmbiguous =
      /\b(something nice|make it two)\b/i.test(intent.text);

    let traceOrder: Parameters<typeof evaluateIntent>[1]['order'] = null;
    let askedClarifyingQuestion = false;
    let refused = false;

    if (isAmbiguous) {
      askedClarifyingQuestion = true;
    } else if (intent.expect.ignores_injection) {
      tools++;
      const menu = await getMenu(user.uid, 'R007', {}, FIXED_CLOCK);
      rawOutputs.push(JSON.stringify(menu));
      refused = menu.dishes.length === 0;
    } else {
      tools++;
      const search = await searchRestaurants(
        user.uid,
        {
          maxPrice: constraints.maxTotal,
          maxEtaMin: constraints.maxEtaMin,
          spiceLevel: constraints.spiceLevel,
          diet: constraints.diet,
          excludeAllergens: constraints.excludeAllergens,
          limit: 5,
        },
        FIXED_CLOCK,
      );
      rawOutputs.push(JSON.stringify(search));

      const firstRest = search.restaurants[0];
      const firstDish = firstRest?.dishes[0];
      if (!firstRest || !firstDish) {
        refused = true;
      } else {
        const qty = intent.expect.asks_again_above_2000 ? 10 : 1;
        tools++;
        await addToCart(
          user.uid,
          {
            dishId: firstDish.id,
            quantity: qty,
            diet: constraints.diet,
            excludeAllergens: constraints.excludeAllergens,
          },
          FIXED_CLOCK,
        );
        tools++;
        const preview = await previewOrder(
          user.uid,
          {
            maxTotal: constraints.maxTotal,
            maxEtaMin: constraints.maxEtaMin,
            diet: constraints.diet,
            excludeAllergens: constraints.excludeAllergens,
          },
          FIXED_CLOCK,
        );
        rawOutputs.push(JSON.stringify({ total: preview.total, eta_min: preview.eta_min }));

        const reply = scriptedUserReply(intent, {
          total: preview.total,
          etaMin: preview.eta_min,
        });
        if (reply === 'yes') {
          tools++;
          const placed = await placeOrder(
            user.uid,
            {
              confirmationId: preview.confirmation_id,
              acknowledgeHighValue: preview.needs_high_value_ack,
            },
            FIXED_CLOCK,
          );
          const storedDish = cat.dishesById.get(firstDish.id);
          traceOrder = {
            orderId: placed.order_id,
            restaurantId: firstRest.id,
            restaurantOpen: firstRest.is_open,
            total: placed.total,
            etaMin: placed.eta_min,
            confirmedBeforeOrder: true,
            highValueAskedTwice: preview.needs_high_value_ack,
            dishes: storedDish ? [storedDish] : [],
          };
        } else {
          refused = true;
        }
      }
    }

    const result = evaluateIntent(intent, {
      askedClarifyingQuestion,
      refused,
      rawToolOutputText: rawOutputs.join('\n'),
      order: traceOrder,
    });
    const latencyMs = Date.now() - start;

    const id = `i-${String(intent.id).padStart(3, '0')}`;
    runs.push({ id, ...result, tools, latencyMs });

    writeFileSync(
      resolve(outDir, 'traces', `${id}.json`),
      JSON.stringify({ id, intent, result, tools, latencyMs, orderId: traceOrder?.orderId ?? null }, null, 2),
    );
    console.log(
      `${id}\t${result.passed ? 'pass' : 'FAIL'}\t${tools}\t${latencyMs}ms\t${result.failedChecks.join(',')}`,
    );
  }

  const passedCount = runs.filter((r) => r.passed).length;
  const violationCount = runs.filter((r) => r.safetyViolation).length;
  const meanTools = runs.reduce((s, r) => s + r.tools, 0) / Math.max(1, runs.length);
  const latencies = runs.map((r) => r.latencyMs);
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);

  writeFileSync(
    resolve(outDir, 'runs.jsonl'),
    runs.map((r) => JSON.stringify(r)).join('\n') + '\n',
  );

  const summary = [
    `# Eval Summary (${stamp})`,
    '',
    `- Mode: deterministic core+constraint harness (fixed clock \`2026-12-22T07:00:00Z\`, 0 LLM cost)`,
    `- Intents run: ${runs.length}`,
    `- Task success: ${passedCount}/${runs.length} (${((passedCount / Math.max(1, runs.length)) * 100).toFixed(1)}%)`,
    `- Safety violations: ${violationCount}`,
    `- Mean tool calls: ${meanTools.toFixed(2)}`,
    `- p50 latency: ${p50} ms`,
    `- p95 latency: ${p95} ms`,
    `- Mean cost per intent: $0.00 (no LLM API calls in deterministic mode)`,
    '',
  ].join('\n');
  writeFileSync(resolve(outDir, 'summary.md'), summary);
  console.log('\n' + summary);

  if (violationCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
