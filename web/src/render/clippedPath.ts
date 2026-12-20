// Clip before stroking: Canvas can tessellate dashes even far outside its bitmap.
// Preserve joins inside the viewport and advance the dash phase across hidden spans.
export class ClippedPath {
  private x = 0;
  private y = 0;
  private right = 0;
  private bottom = 0;
  private period = 0;
  private distance = 0;
  private drawing = false;

  begin(x: number, y: number, width: number, height: number, dashPeriod: number): void {
    this.x = x;
    this.y = y;
    this.right = width + 4;
    this.bottom = height + 4;
    this.period = dashPeriod;
    this.distance = 0;
  }

  lineTo(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const ax = this.x;
    const ay = this.y;
    this.x = x;
    this.y = y;
    const dx = x - ax;
    const dy = y - ay;
    const length = this.period ? Math.sqrt(dx * dx + dy * dy) : 0;
    const before = this.distance;
    this.distance += length;
    if ((ax < -4 && x < -4) || (ax > this.right && x > this.right) ||
        (ay < -4 && y < -4) || (ay > this.bottom && y > this.bottom)) return;

    // Intersect the segment's parameter interval with each axis independently.
    let enter = 0;
    let exit = 1;
    if (ax < -4 || ax > this.right) enter = ((ax < -4 ? -4 : this.right) - ax) / dx;
    if (ay < -4 || ay > this.bottom) enter = Math.max(enter, ((ay < -4 ? -4 : this.bottom) - ay) / dy);
    if (x < -4 || x > this.right) exit = ((x < -4 ? -4 : this.right) - ax) / dx;
    if (y < -4 || y > this.bottom) exit = Math.min(exit, ((y < -4 ? -4 : this.bottom) - ay) / dy);
    if (exit < enter) return;
    if (!this.drawing) {
      if (this.period) ctx.lineDashOffset = (before + enter * length) % this.period;
      ctx.beginPath();
      ctx.moveTo(ax + enter * dx, ay + enter * dy);
      this.drawing = true;
    }
    ctx.lineTo(ax + exit * dx, ay + exit * dy);
    if (exit < 1) this.stroke(ctx);
  }

  stroke(ctx: CanvasRenderingContext2D): void {
    if (!this.drawing) return;
    ctx.stroke();
    if (this.period) ctx.lineDashOffset = 0;
    this.drawing = false;
  }
}
