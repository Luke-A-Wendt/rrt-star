import { hasNextGoal } from '../planner/waypoints.js';
import { INTERACTION } from '../settings.js';

// Arrival is measured in simulation time, but the pause before the next
// drive uses the display clock. A manual edit always gets the next frame.
export class CourseLoop {
  constructor(controls, onShuffle) {
    this.onShuffle = onShuffle;
    this.controls = controls;
    this.reset();
  }

  reset() {
    this.nextDriveAt = null;
  }

  advance(now, state, pointerBusy) {
    if (this.controls.newCourse(state)) return true;
    const pendingEdit = state.edit !== this.controls.options().drive.edit;
    const finished = state.trip.arrived && !hasNextGoal(state);
    if (!finished || this.controls.options().drive.autoCourse === false || state.invalid || pendingEdit || pointerBusy) {
      this.reset();
      return false;
    }

    this.nextDriveAt ??= now + INTERACTION.nextCourseMs;
    if (now < this.nextDriveAt) return false;
    if (!this.controls.shuffle(state)) {
      this.nextDriveAt = now + INTERACTION.retryCourseMs;
      return false;
    }
    this.onShuffle();
    return true;
  }
}
