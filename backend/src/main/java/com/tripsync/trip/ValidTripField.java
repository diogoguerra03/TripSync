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
import java.time.LocalDate;

/**
 * Applies the {@link TripFields} rule of the given kind. Null and empty are left to @NotBlank/@NotNull
 * (or to optionality); text is expected to be normalised already. Works on String and LocalDate fields.
 */
@Documented
@Constraint(validatedBy = ValidTripField.Validator.class)
@Target({ElementType.FIELD, ElementType.PARAMETER})
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidTripField {

    enum Kind { LINE, DESCRIPTION, COUNTRY, DATE }

    Kind value();

    String message() default "is not valid";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    class Validator implements ConstraintValidator<ValidTripField, Object> {

        private Kind kind;

        @Override
        public void initialize(ValidTripField annotation) {
            this.kind = annotation.value();
        }

        @Override
        public boolean isValid(Object value, ConstraintValidatorContext context) {
            String problem = switch (kind) {
                case LINE -> TripFields.lineProblem((String) value);
                case DESCRIPTION -> TripFields.descriptionProblem((String) value);
                case COUNTRY -> TripFields.countryProblem((String) value);
                case DATE -> TripFields.dateProblem((LocalDate) value);
            };
            if (problem == null) {
                return true;
            }
            context.disableDefaultConstraintViolation();
            context.buildConstraintViolationWithTemplate(problem).addConstraintViolation();
            return false;
        }
    }
}
