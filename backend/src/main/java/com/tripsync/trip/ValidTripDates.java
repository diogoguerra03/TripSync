package com.tripsync.trip;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.time.temporal.ChronoUnit;

/**
 * Cross-field rules: endDate is not before startDate (equal is a valid one-day trip) and the trip lasts
 * at most {@value TripFields#MAX_SPAN_DAYS} days between the two dates, measured as
 * {@code ChronoUnit.DAYS.between(start, end)} (end minus start). A trip may therefore cover at most 366
 * calendar days counting both the start and end dates: 2027-01-01..2028-01-01 (365 days apart) is valid,
 * 2027-01-01..2028-01-02 (366 apart) is rejected. Both are reported as errors on the endDate field. Skipped while either date is missing (@NotNull reports it).
 */
@Documented
@Constraint(validatedBy = ValidTripDates.Validator.class)
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidTripDates {

    String message() default "is not a valid trip period";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    class Validator implements ConstraintValidator<ValidTripDates, CreateTripRequest> {
        @Override
        public boolean isValid(CreateTripRequest request, ConstraintValidatorContext context) {
            if (request == null || request.startDate() == null || request.endDate() == null) {
                return true;
            }
            String problem = null;
            if (request.endDate().isBefore(request.startDate())) {
                problem = "must not be before startDate";
            } else if (ChronoUnit.DAYS.between(request.startDate(), request.endDate()) > TripFields.MAX_SPAN_DAYS) {
                problem = "must be at most " + TripFields.MAX_SPAN_DAYS + " days after startDate";
            }
            if (problem == null) {
                return true;
            }
            context.disableDefaultConstraintViolation();
            context.buildConstraintViolationWithTemplate(problem)
                    .addPropertyNode("endDate").addConstraintViolation();
            return false;
        }
    }
}
