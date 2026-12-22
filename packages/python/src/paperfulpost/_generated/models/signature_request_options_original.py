from enum import Enum

class SignatureRequestOptionsOriginal(str, Enum):
    DESTROY = "destroy"
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
