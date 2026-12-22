const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const attendanceRecordSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    isPresent: {
      type: Boolean,
      required: true,
    },
  },
  { _id: false }
);

const attendanceSessionSchema = new mongoose.Schema(
  {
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
    markedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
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
    hours: {
      type: Number,
      required: true,
      min: 0.5,
      default: function () {
        return this.type === "Lab" ? 2 : 1;
      },
    },
    isExtra: {
      type: Boolean,
      default: false,
    },
    startTime: {
      type: Date,
      required: true,
    },
    endTime: {
      type: Date,
      required: true,
    },
    records: {
      type: [attendanceRecordSchema],
      default: [],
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
    collection: "attendance_sessions",
    timestamps: true,
  }
);

attendanceSessionSchema.pre("validate", function () {
  if (this.type === "Theory") {
    if (this.batch === "" || this.batch === undefined) {
      this.batch = null;
    } else if (this.batch !== null) {
      this.invalidate("batch", "batch must be null for Theory sessions");
    }
  } else if (this.type === "Lab" && (!this.batch || !String(this.batch).trim())) {
    this.invalidate("batch", "batch is required for Lab sessions");
  }

  if (this.startTime && this.endTime) {
    if (this.endTime <= this.startTime) {
      this.invalidate("endTime", "endTime must be after startTime");
    } else {
      const durationHours = (this.endTime - this.startTime) / (1000 * 60 * 60);
      if (Math.abs(durationHours - this.hours) > 0.01) {
        this.invalidate(
          "hours",
          `hours (${this.hours}) must match endTime - startTime (${durationHours})`
        );
      }
    }
  }

  if (!this.records || this.records.length === 0) {
    this.invalidate("records", "Attendance session must contain at least one student record");
    return;
  }

  const seen = new Set();
  for (const r of this.records) {
    if (!r || !r.studentId) {
      this.invalidate("records", "Each attendance record must include a valid studentId");
      break;
    }
    const id = r.studentId.toString();
    if (seen.has(id)) {
      this.invalidate("records", "Duplicate studentId in attendance records");
      break;
    }
    seen.add(id);
  }
});

attendanceSessionSchema.index(
  {
    subjectId: 1,
    programmeId: 1,
    academicYear: 1,
    semester: 1,
    division: 1,
    batch: 1,
    type: 1,
    startTime: 1,
  },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
attendanceSessionSchema.index({ teacherId: 1, isDeleted: 1 });
attendanceSessionSchema.index({ markedBy: 1, isDeleted: 1, startTime: 1, endTime: 1 });
attendanceSessionSchema.index({
  "records.studentId": 1,
  academicYear: 1,
  subjectId: 1,
  semester: 1,
  type: 1,
});

module.exports = mongoose.model("AttendanceSession", attendanceSessionSchema);
