from enum import StrEnum

class SignatureRequestResultType0Outcome(StrEnum):
    REFUSED = "refused"
    REJECTED = "rejected"
    SIGNED = "signed"

    def __str__(self) -> str:
        return str(self.value)
