/*
 * Add-on for the M ACOUSTIC CORE (kept in its own file: core.worklet.js is untouched).
 * Appended to the core source at load time, so BMWCore, GEARBOX, RW, clamp, sstep, lerp are in scope.
 * Without any of the messages below a core behaves exactly as shipped.
 *
 *  { t: 'sync', v, vw, rpm, gear, air, pace, grid, on }
 *                        Locks the acoustic core onto the game vehicle's real speed, driven wheel
 *                        speed, RPM, gear, air state, and pace multiplier, while keeping all engine,
 *                        exhaust, turbo, overrun burble, shift crack, and tyre sound layers alive.
 *  { t: 'sleep', v }     A car nobody can hear costs nothing: rendering is skipped (silence out).
 *  { t: 'run' }          Engine already running (rival cars or joining mid-stage: no starter crank).
 */
;(function () {
  var P = BMWCore.prototype, onMessage = P.onMessage, step = P.step, render = P.render;
  P.onMessage = function (d) {
    if (d && d.t === 'sync') {
      this._syncV = +d.v || 0;
      this._syncOn = d.on ? 1 : 0;
      this._syncPace = d.pace > 0 ? +d.pace : 1;
      this._syncGrid = d.grid ? 1 : 0;
      this._syncAir = d.air ? 1 : 0;
      if (d.rpm !== undefined && d.gear !== undefined) {
        this._syncFull = 1;
        this._syncRpm = +d.rpm || 0;
        this._syncVw = d.vw !== undefined ? (+d.vw || 0) : this._syncV;
        this._syncGear = d.gear | 0;
      } else {
        this._syncFull = 0;
      }
      return;
    }
    if (d && d.t === 'sleep') {
      var sl = d.v ? 1 : 0;
      if (this._sleep && !sl) this._lastSyncGear = 0;
      this._sleep = sl;
      return;
    }
    if (d && d.t === 'run') {
      if (this.estate !== 3) {
        this.estate = 3; this.et = 0; this.starterOn = 0; this.pumpOn = 0;
        this.flare = 0; this.cold = 0; this.rpm = this.E.idle; this.gear = 0; this.shift = null;
      }
      this._lastSyncGear = 0;
      this._upshiftT = 0;
      this._blipT = 0;
      return;
    }
    if (d && d.t === 'cmd' && d.c === 'grid') {
      this._lastSyncGear = 0; this._upshiftT = 0; this._blipT = 0; this._syncV = 0; this._syncVw = 0; this._syncRpm = 0;
    }
    return onMessage.call(this, d);
  };
  P.render = function (l, r, n) {
    if (this._sleep) { for (var i = 0; i < n; i++) { l[i] = 0; r[i] = 0; } return; }
    return render.call(this, l, r, n);
  };
  P.step = function (dt) {
    if (this._syncOn && this.estate === 3) {
      if (this._syncFull && !this._syncGrid) {
        var pace = clamp(this._syncPace || 1, 1, 3);
        var GB = GEARBOX[this.cfg.trans];
        var maxG = GB.ratios.length - 1;
        var targetG = clamp(this._syncGear || 1, 1, maxG);
        var idleRpm = lerp(this.E.idle, this.E.coldIdle, sstep(this.cold * 1.5));

        // Map vehicle RPM cleanly across the full rev band with smooth low-speed idle blend
        var maxRpm = this.E.limiter - 40;
        var rawRpm = this._syncRpm * ((this.E.limiter - 140) / 7400);
        var knee = maxRpm * 0.96;
        if (rawRpm > knee) {
          var span = maxRpm - knee;
          rawRpm = knee + span * Math.tanh((rawRpm - knee) / span);
        }
        var stopBlend = sstep((this._syncV - 0.35) / 0.85);
        var coupledRpm = clamp(rawRpm, idleRpm, maxRpm);
        var targetRpm = (this.inp.throttle < 0.08 && !this._syncAir)
          ? lerp(idleRpm, coupledRpm, stopBlend)
          : clamp(rawRpm, idleRpm, maxRpm);

        if (!this._lastSyncGear) {
          // First synced frame after start / run / grid reset: snap directly to the car's live state
          this.v = this._syncV;
          this.vw = this._syncVw;
          this.rpm = targetRpm;
          this.gear = targetG;
          this._lastSyncGear = targetG;
          this._upshiftT = 0;
          this._blipT = 0;
          this.locked = true;
          this.shift = null;
          this.cut = false;
        } else {
          var prevG = this._lastSyncGear;
          var prevRpm = this.rpm;
          var isCabin = !!this.cfg.view;
          var kv = 1 - Math.exp(-dt / 0.032);
          var rpmUp = targetRpm >= prevRpm || this._blipT > 0;
          var rpmTau = (this._upshiftT > 0)
            ? 0.022
            : rpmUp
              ? (isCabin ? 0.022 : 0.028)
              : (isCabin ? 0.045 : 0.056);
          var krpm = 1 - Math.exp(-dt / rpmTau);
          this.v += (this._syncV - this.v) * kv;
          this.vw += (this._syncVw - this.vw) * kv;

          if (targetG !== prevG) {
            if (targetG > prevG) {
              // Crisp sequential/DCT upshift cut; subtle exhaust bark only on hard full-throttle high-RPM pulls
              this.shiftCutT = this.inp.throttle > 0.55 ? 0.038 : 0.018;
              this._upshiftT = 0.12;
              this._blipT = 0;
              var hardPull = this.inp.throttle > 0.78 && prevRpm > 5800;
              var crack = hardPull
                ? this.load * sstep((prevRpm - 5600) / 1700) * [0.10, 0.24, 0.36][this.cfg.mode]
                : 0;
              if (crack > 0.14) this.fart(crack);
              if (this.spool > 0.45 && this.load > 0.55) this.bov(0.18 * this.spool, 0);
              // grp 10 = driveline/gearbox clunk (felt gently inside cockpit)
              this.hit(10, 195, 0.011, isCabin ? 0.085 : 0.035, 0.07, 0.22, 0.18, 1);
              this.rpm = lerp(prevRpm, targetRpm, isCabin ? 0.58 : 0.48);
            } else {
              // Genuine braking / off-throttle downshift: crisp rev-match blip + single overrun pop
              this._blipT = 0.10;
              this._upshiftT = 0;
              if (this.inp.throttle < 0.20 && targetRpm > 3000 && this.cfg.mode > 0) {
                this.pop(0.32 * [0, 0.50, 0.78][this.cfg.mode], false);
              }
              this.hit(10, 175, 0.012, isCabin ? 0.09 : 0.04, 0.07, 0.20, 0.16, 1);
              this.rpm = lerp(prevRpm, targetRpm, isCabin ? 0.52 : 0.40);
            }
            this._lastSyncGear = targetG;
          } else {
            this.rpm += (targetRpm - this.rpm) * krpm;
          }
          if (this._blipT > 0) this._blipT = Math.max(0, this._blipT - dt);
          if (this._upshiftT > 0) this._upshiftT = Math.max(0, this._upshiftT - dt);
          this.gear = targetG;
          this.locked = true;
          this.shift = null;
        }

        // Let pedal smoothing keep pace with the car while keeping audio timers (burbles/bumps) at natural 1x
        if (pace > 1) {
          var pDt = dt * (pace - 1);
          this.thrU += clamp(this.inp.throttle - this.thrU, -pDt * 16, pDt * 12);
          this.brk += clamp(this.inp.brake - this.brk, -pDt * 14, pDt * 10);
        }

        var syncedV = this.v;
        var syncedVw = this.vw;
        var syncedRpm = this.rpm;

        // Prevent BMWCore's internal DCT from overriding the vehicle's actual gearbox
        var savedAuto = this.cfg.auto;
        this.cfg.auto = 0;
        var res = step.call(this, dt);
        this.cfg.auto = savedAuto;

        // Keep core audio state locked cleanly to the game car
        this.v = syncedV;
        this.vw = syncedVw;
        this.rpm = syncedRpm;
        this.gear = targetG;
        this.locked = true;
        this.shift = null;
        this.spin = false;
        this.cut = false;

        var fuel = this.shiftCutT <= 0;
        var Ti = this.E.tqMax * this.tqAt(this.rpm) * (this.E.na ? 1 : 0.42 + 0.58 * this.spool) * this.thr;
        var w = Math.max(this.rpm, 400) * 0.10472;
        Ti = Math.min(Ti, (this.E.pMax * 1.15 * Math.pow(this.thr, 1.6) + 3000) / w);
        var rpmFrac = clamp((this.rpm - idleRpm) / Math.max(1000, this.E.redline - idleRpm), 0, 1);
        var brkAmt = clamp(this.brk, 0, 1);
        var overrunActive = (this._syncV > 0.45 || brkAmt > 0.08) && this.thr < 0.12 && this.rpm > idleRpm + 120;
        // Closed-throttle braking/overrun lets engine load drop cleanly below 0.12 so intake closes and genuine decel overrun engages
        var idleBody = 0.10;
        var blipLoad = this._blipT > 0 ? 0.42 * (this._blipT / 0.10) : 0;
        var thrLoad = fuel ? clamp(Ti / (this.E.tqMax * 0.92), 0, 1) : this.load * 0.42;
        var loadRaw = Math.max(thrLoad, blipLoad, idleBody);
        var loadRate = loadRaw < this.load ? 11.5 : 24;
        this.load += (loadRaw - this.load) * Math.min(1, dt * loadRate);
        if (!fuel) {
          this.Fd = -(this.brk * 420 + 180);
        } else if (this.thr > 0.12) {
          this.Fd = this.thr * 9000;
        } else if (overrunActive) {
          // Gentle, realistic negative engine-braking torque on deceleration without loud whining screech
          this.Fd = -(280 + 620 * rpmFrac + brkAmt * 380);
        } else {
          this.Fd = 0;
        }
        this.slipR = this.inp.skid;
        this.slipF = this.inp.skid * 0.45;
        this.slipV = this.inp.skid > 0.01 ? Math.max(4, Math.abs(this._syncVw - this._syncV) + this.inp.skid * 16) : 0;
        return res;
      }

      // Grid / legacy fallback (used on the standing-start grid for launch control)
      if (this._syncGrid) {
        this._lastSyncGear = 0;
        this.v = 0;
        this.vw = 0;
        return step.call(this, dt);
      }
      var dv = (this._syncV - this.v) * (1 - Math.exp(-dt / 0.07));
      this.v += dv;
      this.vw = this.spin ? Math.max(0, this.vw + dv) : this.v;
      if (this.gear > 0 && !this.shift) {
        var GB2 = GEARBOX[this.cfg.trans], mx = GB2.ratios.length - 1, g = this.gear;
        while (g < mx && this._syncV / RW * GB2.ratios[g] * this.E.final * 9.5493 > this.E.limiter + 250) g++;
        if (g !== this.gear) { this.gear = g; this.locked = false; }
      }
    }
    return step.call(this, dt);
  };
})();
