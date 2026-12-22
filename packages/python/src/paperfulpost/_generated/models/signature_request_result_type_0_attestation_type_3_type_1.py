from enum import Enum

class SignatureRequestResultType0AttestationType3Type1(str, Enum):
    ALTERNATIVE_METHOD = "alternative_method"
    NO_SIGN_OF_PRINTING = "no_sign_of_printing"
    PRINTED = "printed"

    def __str__(self) -> str:
        return str(self.value)
