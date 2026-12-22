from enum import StrEnum

class SignatureRequestResultType0OriginalState(StrEnum):
    DESTROYED = "destroyed"
    HELD = "held"
    PENDING = "pending"
    RELEASED = "released"

    def __str__(self) -> str:
        return str(self.value)
