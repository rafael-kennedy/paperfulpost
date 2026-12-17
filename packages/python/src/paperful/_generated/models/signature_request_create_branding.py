from enum import StrEnum

class SignatureRequestCreateBranding(StrEnum):
    STANDARD = "standard"
    UNBRANDED = "unbranded"

    def __str__(self) -> str:
        return str(self.value)
