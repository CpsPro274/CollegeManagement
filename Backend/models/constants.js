const ACADEMIC_YEAR_REGEX = /^\d{4}-\d{2}$/;

const academicYearField = {
  type: String,
  required: true,
  trim: true,
  match: [ACADEMIC_YEAR_REGEX, "academicYear must follow YYYY-YY format (e.g. 2026-27)"],
  validate: {
    validator: function (val) {
      if (!ACADEMIC_YEAR_REGEX.test(val)) return false;
      const [startStr, endStr] = val.split("-");
      const expectedEnd = (Number(startStr) + 1) % 100;
      return Number(endStr) === expectedEnd;
    },
    message: "academicYear end must equal start + 1 (e.g. 2026-27)",
  },
};

const semesterField = {
  type: Number,
  required: true,
  min: 1,
  max: 16,
};

module.exports = {
  ACADEMIC_YEAR_REGEX,
  academicYearField,
  semesterField,
};
