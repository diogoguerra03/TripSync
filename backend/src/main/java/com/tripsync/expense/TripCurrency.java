package com.tripsync.expense;

import java.util.Optional;

/**
 * The currencies a trip can use, with the number of decimals of each minor unit. The server is the authority for
 * that number. The same codes are listed in V12 (trips_currency_check): a new one needs both.
 */
enum TripCurrency {
    EUR(2), USD(2), GBP(2), CHF(2), SEK(2), NOK(2), DKK(2), PLN(2), CZK(2), CAD(2), AUD(2), BRL(2), JPY(0);

    static final TripCurrency DEFAULT = EUR;

    private final int minorUnitDigits;

    TripCurrency(int minorUnitDigits) {
        this.minorUnitDigits = minorUnitDigits;
    }

    int minorUnitDigits() {
        return minorUnitDigits;
    }

    /** Exactly the ISO 4217 code in upper case; nothing is corrected. */
    static Optional<TripCurrency> of(String code) {
        for (TripCurrency currency : values()) {
            if (currency.name().equals(code)) {
                return Optional.of(currency);
            }
        }
        return Optional.empty();
    }
}
