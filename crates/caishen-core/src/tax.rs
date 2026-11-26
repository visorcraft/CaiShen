use crate::time::Date;

/// One estimated-tax installment in a tax year.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Installment {
    pub due: Date,
    pub amount_due: Option<i64>,
    pub linked_net: i64,
}

/// Spills an unlinked net tax payment across installments in due-date order.
///
/// Skips installments whose `amount_due` is unknown (`None`) and installments that have no
/// remaining unpaid balance. Excess beyond all known amounts due is not added onto the last
/// installment; use [`year_credit`] for the year-level credit.
pub fn allocate_unlinked(installments: &mut [Installment], net: i64) {
    let mut remaining = net as i128;
    if remaining <= 0 {
        return;
    }

    let mut order: Vec<usize> = (0..installments.len()).collect();
    order.sort_by_key(|&idx| installments[idx].due);

    for idx in order {
        if remaining <= 0 {
            break;
        }
        let installment = &mut installments[idx];
        let Some(due) = installment.amount_due else {
            continue;
        };
        let owed = (due as i128) - (installment.linked_net as i128);
        if owed <= 0 {
            continue;
        }
        let applied = remaining.min(owed);
        installment.linked_net = ((installment.linked_net as i128) + applied) as i64;
        remaining -= applied;
    }
}

/// Computes the year-level tax credit: `max(0, net_paid - known_due)`.
///
/// `known_due` omits installments with unknown amounts due; `net_paid` includes every linked and
/// unlinked net payment for the year (excluding processor fees).
pub fn year_credit(known_due: i64, net_paid: i64) -> i64 {
    let diff = (net_paid as i128) - (known_due as i128);
    if diff <= 0 {
        0
    } else {
        diff.min(i64::MAX as i128) as i64
    }
}
