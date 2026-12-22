from enum import StrEnum

class SignatureRequestResultType0OriginalReleaseType0Status(StrEnum):
    CONFIRMED = "confirmed"
    MAILED = "mailed"
    PENDING = "pending"

    def __str__(self) -> str:
        return str(self.value)
