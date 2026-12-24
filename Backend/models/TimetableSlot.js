const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const timetableSlotSchema = new mongoose.Schema(
  {
    programmeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Programme",
      required: true,
    },
    academicYear: academicYearField,
    semester: semesterField,
    division: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    batch: {
      type: String,
      default: null,
      trim: true,
      uppercase: true,
    },
    type: {
      type: String,
      enum: ["Theory", "Lab"],
      required: true,
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    allocationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SubjectAllocation",
      required: true,
    },
    dayOfWeek: {
      type: Number,
      required: true,
      min: 1,
      max: 6,
    },
    startTime: {
      type: String,
      required: true,
      trim: true,
      match: [TIME_HHMM_RE, "startTime must be in HH:MM (24h) format"],
    },
    endTime: {
      type: String,
      required: true,
      trim: true,
      match: [TIME_HHMM_RE, "endTime must be in HH:MM (24h) format"],
      validate: {
        validator: function (val) {
          return !this.startTime || val > this.startTime;
        },
        message: "endTime must be after startTime",
      },
    },
    room: {
      type: String,
      trim: true,
      maxlength: 80,
      default: null,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: "timetable_slots",
    timestamps: true,
  }
);

timetableSlotSchema.pre("validate", function () {
  if (this.type === "Theory") {
    if (this.batch === "" || this.batch === undefined) {
      this.batch = null;
    } else if (this.batch !== null) {
      this.invalidate("batch", "batch must be null for Theory slots");
    }
  } else if (this.type === "Lab" && (!this.batch || !String(this.batch).trim())) {
    this.invalidate("batch", "batch is required for Lab slots");
  }
});

timetableSlotSchema.index({ programmeId: 1, academicYear: 1, semester: 1, division: 1, dayOfWeek: 1 });
timetableSlotSchema.index({ teacherId: 1, dayOfWeek: 1 });

module.exports = mongoose.model("TimetableSlot", timetableSlotSchema);
