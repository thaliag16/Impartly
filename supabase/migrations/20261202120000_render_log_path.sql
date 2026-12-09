-- Phase 2 (Listen): record which render path ran in the render cost log
-- (lib/briefing/render-path.ts): "webgpu" (the graphics chip, full-precision model),
-- "wasm-4" or "wasm-1" (the 8-bit model on WASM with 4 threads or 1), or "stand-in" (the
-- UI tests' tone renderer). It tells the iPhone's real-time factor on each path apart.
--
-- Nullable: rows written before this column existed have no path. The app always sends
-- one (lib/briefing/render-log.ts refuses a report without it). RLS is unchanged: the
-- table keeps its select-own and insert-own policies; users gain insert on this one
-- column only (still no update or delete). Not a fingerprint: four fixed values.

alter table public.render_log
  add column render_path text
    check (render_path in ('webgpu', 'wasm-4', 'wasm-1', 'stand-in'));

grant insert (render_path) on table public.render_log to authenticated;
