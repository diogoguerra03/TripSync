package com.tripsync.common;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.exc.MismatchedInputException;

/** Standard MVC errors as application/problem+json, with generic details only. */
@RestControllerAdvice
public class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    /**
     * Last resort for unexpected failures: generic 500. Nothing from the exception message reaches the
     * client or the log (messages can embed SQL, values or tokens). The ERROR log line carries only the
     * correlation id, the ROOT cause class name and the first com.tripsync stack frame (class.method:line).
     * Spring Security exceptions are rethrown untouched so the ExceptionTranslationFilter still renders
     * the 401/403 through the configured entry point and access-denied handler.
     */
    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> handleUnexpected(Exception ex) throws Exception {
        if (ex instanceof AuthenticationException || ex instanceof AccessDeniedException) {
            throw ex;
        }
        String reference = UUID.randomUUID().toString().substring(0, 8);
        Throwable root = rootCause(ex);
        log.error("Unhandled exception (reference {}): root cause {} at {}",
                reference, root.getClass().getName(), firstApplicationFrame(root, ex));
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.INTERNAL_SERVER_ERROR, "An unexpected error occurred.");
        problem.setTitle("Internal Server Error");
        problem.setProperty("reference", reference);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(problem);
    }

    private static Throwable rootCause(Throwable ex) {
        Throwable root = ex;
        for (int depth = 0; root.getCause() != null && root.getCause() != root && depth < 50; depth++) {
            root = root.getCause();
        }
        return root;
    }

    /** First com.tripsync frame of the root cause, else of the top-level exception; never any message. */
    private static String firstApplicationFrame(Throwable root, Throwable top) {
        for (Throwable t : new Throwable[] {root, top}) {
            for (StackTraceElement frame : t.getStackTrace()) {
                if (frame.getClassName().startsWith("com.tripsync")) {
                    return frame.getClassName() + "." + frame.getMethodName() + ":" + frame.getLineNumber();
                }
            }
        }
        return "unknown";
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Validation failed.");
        problem.setTitle("Bad Request");
        List<Map<String, String>> errors = ex.getBindingResult().getFieldErrors().stream()
                .map(e -> Map.of("field", e.getField(), "message", String.valueOf(e.getDefaultMessage())))
                .toList();
        problem.setProperty("errors", errors);
        return handleExceptionInternal(ex, problem, headers, status, request);
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Malformed request body.");
        problem.setTitle("Bad Request");
        Map<String, String> error = propertyError(ex);
        if (error != null) {
            problem.setProperty("errors", List.of(error));
        }
        return handleExceptionInternal(ex, problem, headers, status, request);
    }

    /** Property names the client may see: plain identifiers of our own DTOs, never arbitrary text. */
    private static final Pattern SAFE_PROPERTY = Pattern.compile("[A-Za-z][A-Za-z0-9_]{0,63}");

    /**
     * When a JSON value could not be converted into the property it belongs to (wrong type, unparsable
     * date), reports that property so the client can highlight it. Only the property path is used: the
     * exception message (which quotes the offending value) is never read. Syntax errors and failures
     * without a property path yield null, and the response stays the generic one.
     */
    private static Map<String, String> propertyError(Throwable ex) {
        Throwable t = ex;
        for (int depth = 0; t != null && depth < 20; depth++, t = t.getCause()) {
            if (t instanceof MismatchedInputException mismatch) {
                String field = fieldPath(mismatch.getPath());
                if (field == null) {
                    return null;
                }
                Class<?> target = mismatch.getTargetType();
                String message = target == LocalDate.class ? "must be a valid date (yyyy-MM-dd)"
                        : target == String.class ? "must be a string"
                        : "has an invalid value";
                return Map.of("field", field, "message", message);
            }
        }
        return null;
    }

    private static String fieldPath(List<JacksonException.Reference> path) {
        StringBuilder field = new StringBuilder();
        for (JacksonException.Reference ref : path) {
            String name = ref.getPropertyName();
            if (name != null) {
                if (!SAFE_PROPERTY.matcher(name).matches()) {
                    return null;
                }
                field.append(field.isEmpty() ? "" : ".").append(name);
            } else if (ref.getIndex() >= 0) {
                field.append('[').append(ref.getIndex()).append(']');
            }
        }
        return field.isEmpty() || field.charAt(0) == '[' ? null : field.toString();
    }
}
